import * as WT from '../law/wt.js';
import {
  naLewo,
  type Obszar,
  obroc,
  obrocObszar,
  odleglosc,
  type Pierscien,
  type Punkt,
  pole,
  ramkaObszaru,
  rozdziel,
  scal,
  srodekCiezkosci,
  uprosc,
  zmiesciKwadrat,
} from './geometria.js';

/**
 * Co leży po drugiej stronie boku działki. Od tego zależą odległości. „teren” to inny teren planu na tej samej
 * działce: linia rozgraniczająca, a nie granica nieruchomości.
 */
export type Sasiedztwo = 'droga' | 'zabudowana' | 'niezabudowana' | 'las' | 'kolej' | 'woda' | 'teren' | 'nieznane';

export interface Bok {
  /** Litera używana na rysunku i w rozmowie: A, B, C… */
  id: string;
  punkty: Punkt[];
  dlugosc: number;
  /** Strona świata, w którą bok jest zwrócony (na zewnątrz działki). */
  strona: string;
  sasiedztwo: Sasiedztwo;
  opis?: string;
}

export interface Dzialka {
  /** Obrys w układzie lokalnym (metry od `poczatek`). */
  obrys: Obszar;
  /** Położenie zera układu lokalnego w PUWG 1992 (EPSG:2180): x = wschód, y = północ. */
  poczatek: Punkt;
  powierzchnia: number;
  boki: Bok[];
}

const STRONY = ['wschód', 'płn.-wschód', 'północ', 'płn.-zachód', 'zachód', 'płd.-zachód', 'południe', 'płd.-wschód'];

export const stronaSwiata = (dx: number, dy: number): string =>
  STRONY[(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8] as string;

const LITERY = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const literaBoku = (i: number): string =>
  i < 26 ? (LITERY[i] as string) : `${LITERY[Math.floor(i / 26) - 1]}${LITERY[i % 26]}`;

/**
 * Skleja kolejne odcinki, które biegną prawie w tym samym kierunku, w jeden bok.
 * Ewidencja ma często kilkanaście punktów na jednej prostej granicy.
 */
export function boki(obrys: Obszar, tolerancja = 12): Bok[] {
  const wynik: Bok[] = [];
  for (const r of obrys) {
    const n = r.length;
    if (n < 3) continue;
    const kat = (i: number) => {
      const a = r[i % n] as Punkt;
      const b = r[(i + 1) % n] as Punkt;
      return (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    };
    const roz = (a: number, b: number) => Math.abs(((a - b + 540) % 360) - 180);
    let start = 0;
    for (let i = 0; i < n; i++)
      if (roz(kat(i), kat((i + n - 1) % n)) > tolerancja) {
        start = i;
        break;
      }
    let punkty: Punkt[] = [r[start] as Punkt];
    let bazowy = kat(start);
    for (let k = 0; k < n; k++) {
      const i = (start + k) % n;
      if (k > 0 && roz(kat(i), bazowy) > tolerancja) {
        wynik.push(zrobBok(punkty));
        punkty = [r[i] as Punkt];
        bazowy = kat(i);
      }
      punkty.push(r[(i + 1) % n] as Punkt);
    }
    wynik.push(zrobBok(punkty));
  }
  return wynik.map((b, i) => ({ ...b, id: literaBoku(i) }));
}

function zrobBok(punkty: Punkt[]): Bok {
  const a = punkty[0] as Punkt;
  const b = punkty[punkty.length - 1] as Punkt;
  let dlugosc = 0;
  for (let i = 1; i < punkty.length; i++) dlugosc += odleglosc(punkty[i - 1] as Punkt, punkty[i] as Punkt);
  // Obrys biegnie w lewo, więc zewnętrzna normalna to kierunek obrócony o -90°.
  return { id: '', punkty, dlugosc, strona: stronaSwiata(b.y - a.y, -(b.x - a.x)), sasiedztwo: 'nieznane' };
}

/** Buduje działkę (także z kilku sąsiadujących) z obrysów w EPSG:2180. */
export function dzialkaZObrysow(obrysy: Pierscien[]): Dzialka {
  const wszystkie = obrysy.flat();
  const b = ramkaObszaru([wszystkie]);
  const poczatek = { x: Math.round((b.minX + b.maxX) / 2), y: Math.round((b.minY + b.maxY) / 2) };
  const lokalne = obrysy.map((r) => naLewo(r.map((p) => ({ x: p.x - poczatek.x, y: p.y - poczatek.y }))));
  const obrys = scal(lokalne).map((r) => uprosc(r, 0.03));
  return { obrys, poczatek, powierzchnia: pole(obrys), boki: boki(obrys) };
}

/**
 * Części terenu, które się nie stykają, od największej. Każda jest osobną działką budowlaną,
 * więc wskaźniki z planu liczy się dla niej osobno. Litery boków zostają takie jak w całości.
 */
export function kompleksy(d: Dzialka): Dzialka[] {
  const czesci = rozdziel(d.obrys);
  if (czesci.length < 2) return [d];
  return czesci.map((obrys) => {
    const punkty = new Set(obrys.flat());
    return {
      obrys,
      poczatek: d.poczatek,
      powierzchnia: pole(obrys),
      boki: d.boki.filter((b) => punkty.has(b.punkty[0] as Punkt)),
    };
  });
}

export interface Ksztalt {
  /** Boki najmniejszego prostokąta opisanego na działce [m]. */
  dlugosc: number;
  szerokosc: number;
  /** Kąt dłuższego boku prostokąta względem osi wschód–zachód [rad]. */
  kat: number;
  /** Jaka część prostokąta opisanego jest działką (1 = idealny prostokąt). */
  regularnosc: number;
  /** Czy da się wyznaczyć kwadrat 16 × 16 m (od tego zależy zabudowa przy granicy). */
  kwadrat16: boolean;
}

export function ksztalt(obrys: Obszar): Ksztalt {
  let naj = { pole: Infinity, kat: 0, w: 0, h: 0 };
  const c = srodekCiezkosci(obrys);
  for (const r of obrys)
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Punkt;
      const b = r[(i + 1) % r.length] as Punkt;
      if (odleglosc(a, b) < 0.5) continue;
      const kat = Math.atan2(b.y - a.y, b.x - a.x);
      const q = ramkaObszaru(obrocObszar(obrys, -kat, c));
      const w = q.maxX - q.minX;
      const h = q.maxY - q.minY;
      if (w * h < naj.pole) naj = { pole: w * h, kat, w, h };
    }
  const poprzeczny = naj.h > naj.w;
  return {
    dlugosc: Math.max(naj.w, naj.h),
    szerokosc: Math.min(naj.w, naj.h),
    kat: poprzeczny ? naj.kat + Math.PI / 2 : naj.kat,
    regularnosc: pole(obrys) / naj.pole,
    kwadrat16: zmiesciKwadrat(obrys, WT.KWADRAT_WASKIEJ_DZIALKI),
  };
}

export const doPuwg = (d: Dzialka, p: Punkt): Punkt => ({ x: p.x + d.poczatek.x, y: p.y + d.poczatek.y });
export const zPuwg = (d: Dzialka, p: Punkt): Punkt => ({ x: p.x - d.poczatek.x, y: p.y - d.poczatek.y });
export { obroc };
