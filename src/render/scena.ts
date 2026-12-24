import type { Analiza } from '../analiza.js';
import { polacie } from '../engine/dach.js';
import { RODZAJE } from '../engine/rodzaje.js';
import type { Chlonnosc, DachBryly, Otoczenie, Wariant, Zabudowa } from '../engine/typy.js';
import { type Obszar, type Pierscien, type Punkt, punktWewnetrzny } from '../geo/geometria.js';
import { dokladnosc, zastrzezenie } from '../tools/podpis.js';
import { opisBudynku, opisZastanych } from '../tools/zastane.js';

/**
 * Scena dla widoku 3D: same współrzędne i liczby, bez logiki. Trafia do widżetu w `_meta`,
 * więc nie zajmuje miejsca w kontekście modelu.
 */
export type XY = [number, number];
export type Linia = XY[];

/** Dach stromy: okap, kąt, poddasze i ściany: dwie połacie, a po nich dwa szczyty, w metrach nad terenem. */
export interface DachSceny {
  o: number;
  k: number;
  p?: 1;
  f: [number, number, number][][];
}

export interface ScenaWariantu {
  id: string;
  nazwa: string;
  rodzaj: Zabudowa;
  /** Nazwa głównej powierzchni i jej wielkość: PUM, powierzchnia użytkowa domów albo najmu. */
  skrot: string;
  uzytkowa: number;
  pum: number;
  uslugi: number;
  mieszkania: number;
  kondygnacje: number;
  wysokosc: number;
  calkowita: number;
  zabudowa: number;
  zielen: number;
  intensywnosc: number;
  miejsca: { wymagane: number; naziemne: number; podziemne: number; poziomy: number };
  ogranicza: string;
  chwyty: { co: string; podstawa: string; haczyk: string }[];
  kontrole: { nazwa: string; status: 's' | 'u' | 'n'; opis: string; podstawa: string }[];
  /**
   * Budynki: rzut, liczba kondygnacji, wysokość, poziom parteru, wysokość kondygnacji, cofnięta góra, zielony dach,
   * plac przy dokach, numery ścian bez okien, miejsce na podpis wewnątrz rzutu, dach stromy.
   */
  bryly: {
    r: Linia;
    n: number;
    h: number;
    c: number;
    k: number;
    g?: Linia;
    z?: 1;
    p?: Linia;
    s?: number[];
    o?: XY;
    d?: DachSceny;
  }[];
  stanowiska: Linia[];
  jezdnie: Linia[];
  chodniki: Linia[];
  plac?: Linia;
  rekreacja?: Linia;
  odpady?: Linia;
  garaz?: Linia[];
  rampa?: Linia;
  drzewa: XY[];
  slonce: [number, number, number][];
  /** To nie koncepcja, tylko stan dzisiejszy: budynki, które stoją teraz. */
  dzis?: 1;
}

export interface Scena {
  wersja: 1;
  analiza: string;
  tytul: string;
  miejsce: string;
  powierzchnia: number;
  /** Położenie zera sceny w PUWG 1992 [m]; dzięki niemu rysunek CAD trafia w swoje miejsce w Polsce. */
  poczatek: XY;
  /** Położenie geograficzne [°], z niego widok liczy słońce i godzinę zegarową. */
  szerokosc: number;
  dlugosc: number;
  zbieznosc: number;
  godzinySlonca: number;
  obrys: Linia[];
  boki: { id: string; m: number; p: XY; n: XY; droga: boolean }[];
  obszar: Linia[];
  /** Budynki dookoła; `w` oznacza budynek, który stoi na działce i zostaje, `n` liczbę jego kondygnacji. */
  sasiedzi: { r: Linia; h: number; w?: 1; n?: number }[];
  /** Linie zabudowy z rysunku planu. */
  linie?: Linia[];
  /** Obrys całej działki, gdy koncepcja obejmuje tylko jej część w jednym terenie planu. */
  cala?: Linia[];
  drogi: { l: Linia; n: string }[];
  parametry: { nazwa: string; tekst: string; zrodlo: string }[];
  dzwignie: { zmiana: string; pum: number }[];
  uwagi: string[];
  warianty: ScenaWariantu[];
  /** Budynki stojące dziś w miejscu koncepcji: do rozbiórki albo, w przykładach, do porównania. */
  stoi?: { r: Linia; n: number; h: number }[];
  /** Co stoi na działce i co z tego wynika, zdaniami. */
  zastane?: string[];
  zastrzezenie: string;
  /** Zmierzona dokładność modelu, jednym zdaniem. */
  dokladnosc: string;
}

const z = (v: number) => Math.round(v * 100) / 100;
const xy = (p: Punkt): XY => [z(p.x), z(p.y)];
const pierscien = (r: Pierscien): Linia => r.map(xy);
const obszar = (o: Obszar): Linia[] => o.map(pierscien);

function dachSceny(rzut: Pierscien, d: DachBryly, szczyt: number): DachSceny {
  const { polacie: dwie, szczyty } = polacie(rzut, d.okap, szczyt);
  return {
    o: z(d.okap),
    k: Math.round(d.kat),
    ...(d.poddasze ? { p: 1 as const } : {}),
    f: [...dwie, ...szczyty].map((s) => s.map((q): [number, number, number] => [z(q.x), z(q.y), z(q.z)])),
  };
}

function wariant(w: Wariant, rodzaj: Zabudowa): ScenaWariantu {
  const p = w.powierzchnie;
  return {
    id: w.id,
    nazwa: w.nazwa,
    rodzaj,
    skrot: RODZAJE[rodzaj].skrot,
    uzytkowa: Math.round(RODZAJE[rodzaj].mieszkalny ? p.pum : p.uslugi),
    pum: Math.round(p.pum),
    uslugi: Math.round(p.uslugi),
    mieszkania: w.mieszkania,
    kondygnacje: w.bryly[0]?.kondygnacje ?? 0,
    wysokosc: z(w.bryly[0]?.wysokosc ?? 0),
    calkowita: Math.round(p.calkowita),
    zabudowa: z(w.udzialZabudowy * 100),
    zielen: z(w.zielen * 100),
    intensywnosc: z(w.intensywnosc),
    miejsca: {
      wymagane: w.stanowiska.wymagane,
      naziemne: w.stanowiska.naziemne,
      podziemne: w.stanowiska.podziemne,
      poziomy: w.teren.garaz?.poziomy ?? 0,
    },
    ogranicza: w.ogranicza,
    chwyty: w.chwyty ?? [],
    kontrole: w.kontrole.map((k) => ({
      nazwa: k.nazwa,
      status: k.status === 'spełnione' ? 's' : k.status === 'uwaga' ? 'u' : 'n',
      opis: k.opis,
      podstawa: k.podstawa,
    })),
    bryly: w.bryly.map((b) => ({
      r: pierscien(b.rzut),
      n: b.kondygnacje,
      h: z(b.wysokosc),
      c: b.cokol,
      k: z(b.wysokoscKondygnacji),
      ...(b.cofnieta ? { g: pierscien(b.cofnieta) } : {}),
      ...(b.zielonyDach ? { z: 1 as const } : {}),
      ...(b.plac ? { p: pierscien(b.plac) } : {}),
      ...(b.slepe ? { s: [...b.slepe] } : {}),
      ...(b.dach ? { d: dachSceny(b.rzut, b.dach, b.wysokosc) } : {}),
      o: xy(punktWewnetrzny([b.rzut])),
    })),
    stanowiska: w.teren.parkingi.flatMap((g) => g.stanowiska.map(pierscien)),
    jezdnie: [
      ...w.teren.parkingi.map((g) => pierscien(g.manewrowa)),
      ...obszar(w.teren.dojazdy),
      ...w.bryly.flatMap((b) => (b.plac ? [pierscien(b.plac)] : [])),
    ],
    chodniki: obszar(w.teren.dojscia),
    plac: w.teren.placZabaw && pierscien(w.teren.placZabaw),
    rekreacja: w.teren.rekreacja && pierscien(w.teren.rekreacja),
    odpady: w.teren.odpady && pierscien(w.teren.odpady),
    garaz: w.teren.garaz && obszar(w.teren.garaz.obrys),
    rampa: w.teren.garaz?.wjazd && pierscien(w.teren.garaz.wjazd),
    drzewa: w.teren.drzewa.map(xy),
    slonce: (w.slonce?.punkty ?? []).map((q) => [z(q.x), z(q.y), z(q.godziny)]),
  };
}

/** To, co stoi dziś, jako ostatnia zakładka: do porównania z koncepcją i zamiast niej, gdy nic nowego się nie mieści. */
function stanDzisiejszy(c: Chlonnosc): ScenaWariantu[] {
  const s = c.istniejace;
  if (!s || (s.zabudowa < 60 && c.warianty.length)) return [];
  const A = c.dzialka.powierzchnia;
  const najwyzszy = s.budynki.reduce((a, b) => (b.wysokosc > a.wysokosc ? b : a));
  return [
    {
      id: 'DZIŚ',
      nazwa: 'Stan dzisiejszy',
      dzis: 1,
      rodzaj: c.zabudowa,
      skrot: 'Mieszkania dziś',
      uzytkowa: Math.round(s.uzytkowa),
      pum: Math.round(s.uzytkowa),
      uslugi: 0,
      mieszkania: 0,
      kondygnacje: Math.max(0, ...s.budynki.map((b) => b.kondygnacje ?? 0)),
      wysokosc: z(najwyzszy.wysokosc),
      calkowita: Math.round(s.calkowita),
      zabudowa: z((s.zabudowa / A) * 100),
      zielen: 0,
      intensywnosc: z(s.calkowita / A),
      miejsca: { wymagane: 0, naziemne: 0, podziemne: 0, poziomy: 0 },
      ogranicza: '',
      chwyty: [],
      kontrole: [],
      // Budynki, które zostają, są już na scenie jak sąsiedzi, więc tu tylko te, które koncepcja usuwa.
      bryly: s.budynki
        .filter((b) => !b.zostaje)
        .flatMap((b) =>
          b.rzut.map((r) => {
            const n = b.kondygnacje ?? 1;
            return {
              r: pierscien(r),
              n,
              h: z(b.wysokosc),
              c: 0.3,
              k: z((b.wysokosc - 0.6) / n),
              o: xy(punktWewnetrzny([r])),
            };
          }),
        ),
      stanowiska: [],
      jezdnie: [],
      chodniki: [],
      drzewa: [],
      slonce: [],
    },
  ];
}

/** Skąd jest wynik i co stoi dookoła; reszta sceny pochodzi z samych obliczeń. */
export interface OpisSceny {
  analiza: string;
  tytul: string;
  miejsce: string;
  szerokosc: number;
  dlugosc: number;
  otoczenie?: Otoczenie;
  linie?: Punkt[][];
  cala?: Obszar;
}

export function scenaWyniku(c: Chlonnosc, o: OpisSceny, podpis = zastrzezenie()): Scena {
  const zastane = c.istniejace?.budynki ?? [];
  const znikaja = zastane.filter((b) => !b.zostaje);
  return {
    wersja: 1,
    analiza: o.analiza,
    tytul: o.tytul,
    miejsce: o.miejsce,
    powierzchnia: Math.round(c.dzialka.powierzchnia),
    poczatek: [c.dzialka.poczatek.x, c.dzialka.poczatek.y],
    szerokosc: o.szerokosc,
    dlugosc: o.dlugosc,
    zbieznosc: (((o.dlugosc - 19) * Math.PI) / 180) * Math.sin((o.szerokosc * Math.PI) / 180),
    godzinySlonca: c.warianty[0]?.slonce?.wymaganeGodziny ?? 3,
    obrys: obszar(c.dzialka.obrys),
    boki: c.dzialka.boki
      .filter((b) => b.dlugosc >= 5)
      .map((b) => {
        const p = b.punkty[0] as Punkt;
        const k = b.punkty.at(-1) as Punkt;
        const L = Math.hypot(k.x - p.x, k.y - p.y) || 1;
        const s = b.punkty[Math.floor(b.punkty.length / 2)] as Punkt;
        const srodek = b.punkty.length === 2 ? { x: (p.x + k.x) / 2, y: (p.y + k.y) / 2 } : s;
        return {
          id: b.id,
          m: z(b.dlugosc),
          p: xy(srodek),
          n: [z((k.y - p.y) / L), z(-(k.x - p.x) / L)] as XY,
          droga: b.sasiedztwo === 'droga',
        };
      }),
    obszar: obszar(c.obszarZabudowy),
    sasiedzi: [
      ...(o.otoczenie?.budynki ?? []).flatMap((b) => b.rzut.map((r) => ({ r: pierscien(r), h: z(b.wysokosc) }))),
      ...zastane
        .filter((b) => b.zostaje)
        .flatMap((b) => b.rzut.map((r) => ({ r: pierscien(r), h: z(b.wysokosc), w: 1 as const, n: b.kondygnacje }))),
    ],
    ...(znikaja.length
      ? {
          stoi: znikaja.flatMap((b) =>
            b.rzut.map((r) => ({ r: pierscien(r), n: b.kondygnacje ?? 1, h: z(b.wysokosc) })),
          ),
        }
      : {}),
    ...(o.linie?.length ? { linie: o.linie.map((l) => l.map(xy)) } : {}),
    ...(o.cala ? { cala: obszar(o.cala) } : {}),
    drogi: (o.otoczenie?.drogi ?? []).map((d) => ({ l: d.linia.map(xy), n: d.nazwa })),
    parametry: c.parametry.map((p) => ({ nazwa: p.nazwa, tekst: p.tekst, zrodlo: p.pochodzenie })),
    dzwignie: c.dzwignie,
    uwagi: c.uwagi,
    warianty: [...c.warianty.map((w) => wariant(w, c.zabudowa)), ...stanDzisiejszy(c)],
    ...(zastane.length ? { zastane: [...zastane.slice(0, 4).map(opisBudynku), ...opisZastanych(c)] } : {}),
    zastrzezenie: podpis,
    dokladnosc: dokladnosc(c.zabudowa),
  };
}

export function zbudujScene(a: Analiza, podpis = zastrzezenie()): Scena {
  const { teren: t, wynik } = a;
  const e = t.ewid[0];
  return scenaWyniku(
    wynik,
    {
      analiza: a.id,
      tytul: t.nazwa,
      miejsce: e ? `${e.gmina}, obręb ${e.obreb}` : '',
      szerokosc: t.szerokosc,
      dlugosc: t.dlugosc,
      otoczenie: t.osm ?? undefined,
      linie: a.parametry.ustalenia.strefa?.linie.map((l) => l.punkty),
      cala: wynik.dzialka.powierzchnia < 0.985 * t.dzialka.powierzchnia ? t.dzialka.obrys : undefined,
    },
    podpis,
  );
}
