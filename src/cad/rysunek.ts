import type { Linia, Scena, ScenaWariantu, XY } from '../render/scena.js';

/**
 * Rysunek techniczny niezależny od formatu: warstwy i proste elementy. Powstaje ze sceny albo z cudzego pliku
 * DXF, a z niego robimy DXF, podgląd w oknie rozmowy i podgląd na stronie. Współrzędne w metrach, x = wschód.
 */
export interface Warstwa {
  nazwa: string;
  /** Numer koloru AutoCAD (ACI). */
  kolor: number;
  /** Nazwa z polskimi znakami do pokazania na liście (w DXF nazwy są bez nich). */
  opis?: string;
  /** Domyślnie wyłączona w podglądzie. */
  ukryta?: boolean;
}
export type ElementCad =
  | { t: 'linia'; w: string; p: Linia; zamknieta: boolean; z?: number; h?: number; kreska?: boolean }
  /** Płaszczyzna w przestrzeni, np. połać dachu: rzut wierzchołków i ich wysokości. */
  | { t: 'sciana'; w: string; p: Linia; z: number[] }
  | { t: 'kolo'; w: string; p: XY; r: number }
  | { t: 'tekst'; w: string; p: XY; s: string; h: number; kat?: number };
export interface RysunekCad {
  tytul: string;
  uklad: string;
  warstwy: Warstwa[];
  elementy: ElementCad[];
}

export const WARSTWY: Warstwa[] = [
  { nazwa: 'DZIALKA', kolor: 7, opis: 'działka' },
  { nazwa: 'GRANICA_ZABUDOWY', kolor: 1, opis: 'granica zabudowy' },
  { nazwa: 'BUDYNKI', kolor: 5, opis: 'budynki' },
  { nazwa: 'DACH', kolor: 30, opis: 'dach' },
  { nazwa: 'KONDYGNACJE', kolor: 8, opis: 'kondygnacje', ukryta: true },
  { nazwa: 'WYMIARY', kolor: 1, opis: 'wymiary' },
  { nazwa: 'LINIE_ZABUDOWY', kolor: 1, opis: 'linie zabudowy z planu' },
  { nazwa: 'ISTNIEJACE', kolor: 8, opis: 'budynki, które zostają' },
  { nazwa: 'DO_ROZBIORKI', kolor: 33, opis: 'budynki do rozbiórki' },
  { nazwa: 'SASIEDZI', kolor: 9, opis: 'budynki sąsiadów' },
  { nazwa: 'DROGI', kolor: 252, opis: 'drogi' },
  { nazwa: 'JEZDNIE', kolor: 253, opis: 'jezdnie' },
  { nazwa: 'MIEJSCA_POSTOJOWE', kolor: 30, opis: 'miejsca postojowe' },
  { nazwa: 'DOJSCIA', kolor: 254, opis: 'dojścia' },
  { nazwa: 'GARAZ_PODZIEMNY', kolor: 6, opis: 'garaż podziemny' },
  { nazwa: 'PLAC_ZABAW', kolor: 40, opis: 'plac zabaw' },
  { nazwa: 'ODPADY', kolor: 33, opis: 'odpady' },
  { nazwa: 'DRZEWA', kolor: 3, opis: 'drzewa' },
  { nazwa: 'OPISY', kolor: 7, opis: 'opisy' },
];

const liczba = (v: number, m = 1) => v.toFixed(m).replace('.', ',');
const srodek = (r: Linia): XY => {
  const [x, y] = r.reduce(([a, b], [p, q]) => [a + p, b + q], [0, 0]);
  return [(x as number) / r.length, (y as number) / r.length];
};

/** Koncepcja jako rysunek w układzie lokalnym sceny (metry od `scena.poczatek`). */
export function rysunekZeSceny(s: Scena, numer = 0): RysunekCad {
  const w = s.warianty[numer];
  const e: ElementCad[] = [];
  const linia = (warstwa: string, p: Linia, o: Partial<Extract<ElementCad, { t: 'linia' }>> = {}) =>
    e.push({ t: 'linia', w: warstwa, p, zamknieta: true, ...o });
  const linie = (warstwa: string, l: Linia[] | undefined, o = {}) => {
    for (const p of l ?? []) linia(warstwa, p, o);
  };
  const tekst = (p: XY, t: string, h: number, warstwa = 'OPISY') => e.push({ t: 'tekst', w: warstwa, p, s: t, h });

  linie('DZIALKA', s.obrys);
  linie('DZIALKA', s.cala, { kreska: true });
  linie('GRANICA_ZABUDOWY', s.obszar, { kreska: true });
  linie('LINIE_ZABUDOWY', s.linie, { zamknieta: false });
  linie(
    'DO_ROZBIORKI',
    s.stoi?.map((b) => b.r),
    { kreska: true },
  );
  for (const b of s.sasiedzi) linia(b.w ? 'ISTNIEJACE' : 'SASIEDZI', b.r, { h: b.h });
  for (const d of s.drogi) linia('DROGI', d.l, { zamknieta: false });
  if (w) {
    for (const b of w.bryly) {
      const dach = b.d ? b.d.o : b.g ? b.c + (b.n - 1) * b.k : b.h;
      linia('BUDYNKI', b.r, { h: dach });
      for (const f of b.d?.f ?? [])
        e.push({ t: 'sciana', w: 'DACH', p: f.map(([x, y]): XY => [x, y]), z: f.map((q) => q[2]) });
      if (b.g) linia('BUDYNKI', b.g, { z: dach, h: b.h - dach });
      for (let i = 1; i <= b.n; i++)
        linia('KONDYGNACJE', i === b.n && b.g ? b.g : b.r, { z: i === b.n ? dach : b.c + i * b.k });
      tekst(
        b.o ?? srodek(b.r),
        b.d
          ? `${b.n} kond.${b.d.p ? ' z poddaszem' : ''}, ${liczba(b.h)} m, dach ${b.d.k}°`
          : `${b.n} kond., ${liczba(b.h)} m`,
        1.4,
      );
    }
    linie('MIEJSCA_POSTOJOWE', w.stanowiska);
    linie('JEZDNIE', w.jezdnie);
    if (w.rampa) linia('JEZDNIE', w.rampa);
    linie('DOJSCIA', w.chodniki);
    const gl = 3.1 * Math.max(1, w.miejsca.poziomy);
    linie('GARAZ_PODZIEMNY', w.garaz, { z: -gl, h: gl, kreska: true });
    if (w.plac) linia('PLAC_ZABAW', w.plac);
    if (w.rekreacja) linia('PLAC_ZABAW', w.rekreacja);
    if (w.odpady) linia('ODPADY', w.odpady);
    for (const p of w.drzewa) e.push({ t: 'kolo', w: 'DRZEWA', p, r: 2 });
    for (const [a, b] of odleglosci(s, w)) {
      linia('WYMIARY', [a, b], { zamknieta: false });
      tekst([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], liczba(Math.hypot(b[0] - a[0], b[1] - a[1]), 2), 0.9, 'WYMIARY');
    }
  }
  for (const b of s.boki) tekst([b.p[0] + b.n[0] * 1.6, b.p[1] + b.n[1] * 1.6], `${b.id} ${liczba(b.m)} m`, 1.1);
  const punkty = s.obrys.flat();
  const [lewo, dol] = [Math.min(...punkty.map((p) => p[0])), Math.min(...punkty.map((p) => p[1]))];
  tekst([lewo, dol - 7], `${s.tytul}${w ? `   ${w.id} ${w.nazwa}, ${w.skrot} ${w.uzytkowa} m²` : ''}`, 1.6);
  tekst([lewo, dol - 10], s.zastrzezenie, 1);
  return { tytul: s.tytul, uklad: 'lokalny', warstwy: WARSTWY, elementy: e };
}

/** Najkrótsze odległości budynków od boków działki: po jednym wymiarze na bok, najwyżej sześć. */
function odleglosci(s: Scena, w: ScenaWariantu): [XY, XY][] {
  const wynik: [XY, XY, number][] = [];
  for (const r of s.obrys)
    r.forEach((a, i) => {
      const b = r[(i + 1) % r.length] as XY;
      const L2 = (b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2;
      if (L2 < 36) return;
      let naj: [XY, XY, number] | null = null;
      for (const q of w.bryly)
        q.r.forEach((c, j) => {
          const e = q.r[(j + 1) % q.r.length] as XY;
          for (const p of [[(c[0] + e[0]) / 2, (c[1] + e[1]) / 2] as XY, c]) {
            const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * (b[0] - a[0]) + (p[1] - a[1]) * (b[1] - a[1])) / L2));
            const k: XY = [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
            const m = Math.hypot(p[0] - k[0], p[1] - k[1]);
            if (!naj || m < naj[2] - 0.01) naj = [p, k, m];
          }
        });
      if (naj && (naj as [XY, XY, number])[2] < 60) wynik.push(naj);
    });
  return wynik
    .sort((p, q) => p[2] - q[2])
    .slice(0, 6)
    .map(([a, b]) => [a, b]);
}

/** Przelicza współrzędne wszystkich elementów, np. z układu lokalnego na państwowy. */
export function przelicz(r: RysunekCad, f: (p: XY) => XY, uklad: string): RysunekCad {
  return {
    ...r,
    uklad,
    elementy: r.elementy.map((x) =>
      x.t === 'linia' || x.t === 'sciana' ? { ...x, p: x.p.map(f) } : { ...x, p: f(x.p) },
    ),
  };
}
