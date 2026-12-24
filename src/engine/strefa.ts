import { type Bok, boki, type Dzialka, literaBoku } from '../geo/dzialka.js';
import {
  type Obszar,
  odleglosc,
  odlegloscOdOdcinka,
  type Punkt,
  pole,
  promien,
  przeciecie,
  rozdziel,
  suma,
  wewnatrz,
} from '../geo/geometria.js';

/** Teren planu, dla którego liczymy zabudowę, z tym, co wynika z rysunku: granicami, ulicami i liniami zabudowy. */
export interface StrefaPlanu {
  symbol: string;
  /** Granice terenu w układzie działki. */
  obrys: Obszar;
  /** Jaka część działki leży w tym terenie, 0–1. */
  udzial: number;
  /** Pozostałe tereny na działce, od największego. */
  reszta: { symbol: string; udzial: number }[];
  /** Ulice i drogi wewnętrzne w planie. */
  drogi: { symbol: string; obrys: Obszar }[];
  linie: { punkty: Punkt[]; obowiazujaca: boolean }[];
}

/** Rysunek planu i ewidencja rozjeżdżają się o kilkadziesiąt centymetrów, więc tyle uznajemy za całą działkę. */
const CALA = 0.985;
/** Najgłębszy pas przed linią zabudowy, jaki uznajemy za pewny [m]. */
const MAKS_PAS = 40;

const srodekBoku = (b: Bok): Punkt[] =>
  [0.25, 0.5, 0.75].map((t) => {
    let z = t * b.dlugosc;
    for (let i = 1; i < b.punkty.length; i++) {
      const p = b.punkty[i - 1] as Punkt;
      const q = b.punkty[i] as Punkt;
      const L = odleglosc(p, q);
      if (z <= L && L > 0) {
        // Obrys biegnie w lewo, więc na zewnątrz jest po prawej.
        const u = z / L;
        return {
          x: p.x + (q.x - p.x) * u + ((q.y - p.y) / L) * 1.5,
          y: p.y + (q.y - p.y) * u - ((q.x - p.x) / L) * 1.5,
        };
      }
      z -= L;
    }
    return b.punkty.at(-1) as Punkt;
  });

const przyLinii = (p: Punkt, l: Punkt[]): number => {
  let m = Infinity;
  for (let i = 1; i < l.length; i++) m = Math.min(m, odlegloscOdOdcinka(p, l[i - 1] as Punkt, l[i] as Punkt));
  return m;
};

/**
 * Część działki, dla której liczy się wskaźniki: ta, która leży w wybranym terenie. Boki na granicy działki
 * zachowują litery i sąsiedztwo, a nowe biegną po linii rozgraniczającej i nie są granicą nieruchomości.
 */
export function czescWTerenie(d: Dzialka, s: StrefaPlanu): Dzialka {
  const ulica = (b: Bok) => {
    const punkty = srodekBoku(b);
    return s.drogi.find((r) => punkty.filter((p) => wewnatrz(p, r.obrys)).length >= 2);
  };
  const zUlica = (b: Bok): Bok => {
    if (b.sasiedztwo === 'droga') return b;
    const r = ulica(b);
    return r ? { ...b, sasiedztwo: 'droga', opis: `w planie ${r.symbol}` } : b;
  };
  const wspolne = przeciecie(d.obrys, s.obrys);
  if (pole(wspolne) >= CALA * d.powierzchnia) return { ...d, boki: d.boki.map(zUlica) };
  const [czesc] = rozdziel(wspolne);
  if (!czesc) return d;
  let wolna = d.boki.length;
  return {
    obrys: czesc,
    poczatek: d.poczatek,
    powierzchnia: pole(czesc),
    boki: boki(czesc).map((b): Bok => {
      const srodek = srodekBoku(b)[1] as Punkt;
      const stary = d.boki.find(
        (k) => przyLinii(srodek, k.punkty) < 2.2 && b.punkty.every((p) => przyLinii(p, k.punkty) < 1),
      );
      if (stary) return zUlica({ ...b, id: stary.id, sasiedztwo: stary.sasiedztwo, opis: stary.opis });
      const r = ulica(b);
      return {
        ...b,
        id: literaBoku(wolna++),
        sasiedztwo: r ? 'droga' : 'teren',
        opis: r ? `w planie ${r.symbol}` : undefined,
      };
    }),
  };
}

/** Teren przed linią zabudowy, w którym budynek stanąć nie może, i linie, których strony nie dało się ustalić. */
export interface PrzedLinia {
  obszar: Obszar;
  niepewne: number;
}

interface Odcinek {
  p: Punkt;
  q: Punkt;
  /** Wektor od linii na zewnątrz, aż do granicy terenu. */
  n: Punkt;
}

/**
 * Linia zabudowy nie mówi, po której stronie wolno budować; na rysunku widać to z położenia ulicy. Dlatego
 * wykluczamy pas od linii do bliższej ulicy, a gdy ulicy nie ma, do bliższej granicy terenu.
 */
export function przedLinia(d: Dzialka, s: StrefaPlanu): PrzedLinia {
  const drogi = s.drogi.flatMap((r) => r.obrys);
  const odcinki: Odcinek[] = [];
  let niepewne = 0;
  for (const { punkty } of s.linie)
    for (let i = 1; i < punkty.length; i++) {
      const p = punkty[i - 1] as Punkt;
      const q = punkty[i] as Punkt;
      const L = odleglosc(p, q);
      if (L < 0.2 || !blisko(p, q, d.obrys)) continue;
      const n = { x: -(q.y - p.y) / L, y: (q.x - p.x) / L };
      const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const [ulicaL, ulicaP] = [promien(m, n.x, n.y, drogi), promien(m, -n.x, -n.y, drogi)];
      const [granicaL, granicaP] = [promien(m, n.x, n.y, s.obrys), promien(m, -n.x, -n.y, s.obrys)];
      const znak = strona(ulicaL, ulicaP, MAKS_PAS) || strona(granicaL, granicaP, MAKS_PAS);
      const glebokosc = Math.min(znak > 0 ? granicaL : granicaP, znak > 0 ? ulicaL : ulicaP);
      if (!znak || glebokosc > MAKS_PAS) {
        niepewne++;
        continue;
      }
      odcinki.push({ p, q, n: { x: n.x * znak * (glebokosc + 3), y: n.y * znak * (glebokosc + 3) } });
    }
  const wykluczone: Obszar = odcinki.map(({ p, q, n }) => zorientowany([p, q, dodaj(q, n), dodaj(p, n)]));
  // Narożnik: między dwoma pasami zostałby klin, w którym linie nie widzą budynku.
  for (const [i, a] of odcinki.entries())
    for (const b of odcinki.slice(i + 1))
      for (const [v, w] of [
        [a.q, b.p],
        [a.p, b.q],
        [a.p, b.p],
        [a.q, b.q],
      ] as const)
        if (odleglosc(v, w) < 1)
          wykluczone.push(zorientowany([v, dodaj(v, a.n), dodaj(dodaj(v, a.n), b.n), dodaj(v, b.n)]));
  if (!wykluczone.length) return { obszar: [], niepewne };
  const obszar = przeciecie(suma(wykluczone), d.obrys).filter((r) => pole([r]) > 0.5);
  // Linia przecinająca teren w środku (np. od gazociągu) dałaby absurdalnie wielki pas: wtedy jej nie stosujemy.
  return pole(obszar) > 0.75 * d.powierzchnia
    ? { obszar: [], niepewne: niepewne + odcinki.length }
    : { obszar, niepewne };
}

const dodaj = (a: Punkt, b: Punkt): Punkt => ({ x: a.x + b.x, y: a.y + b.y });
const zorientowany = (r: Punkt[]): Punkt[] => {
  let s = 0;
  for (const [i, a] of r.entries()) {
    const b = r[(i + 1) % r.length] as Punkt;
    s += a.x * b.y - b.x * a.y;
  }
  return s < 0 ? [...r].reverse() : r;
};
/** 1 = na lewo, -1 = na prawo, 0 = nie wiadomo. */
const strona = (l: number, p: number, maks: number): number => {
  if (Math.min(l, p) > maks) return 0;
  return l * 1.4 < p ? 1 : p * 1.4 < l ? -1 : 0;
};
/** Czy odcinek przechodzi przez działkę albo tuż obok niej. */
const blisko = (p: Punkt, q: Punkt, o: Obszar): boolean => {
  const n = Math.max(1, Math.ceil(odleglosc(p, q) / 2));
  for (let i = 0; i <= n; i++) {
    const x = { x: p.x + ((q.x - p.x) * i) / n, y: p.y + ((q.y - p.y) * i) / n };
    if (wewnatrz(x, o) || o.some((r) => r.some((a, k) => odlegloscOdOdcinka(x, a, r[(k + 1) % r.length] as Punkt) < 2)))
      return true;
  }
  return false;
};

/** Jak daleko od boku działki biegnie linia zabudowy [m]; bez wartości, gdy ten bok nie ma pasa przed linią. */
export function liniaPrzyBoku(b: Bok, pas: Obszar): number | undefined {
  if (!pas.length) return undefined;
  const p = b.punkty[0] as Punkt;
  const k = b.punkty.at(-1) as Punkt;
  const L = odleglosc(p, k) || 1;
  const n = { x: -(k.y - p.y) / L, y: (k.x - p.x) / L };
  const glebokosci = srodekBoku(b).map((q) => {
    const start = { x: q.x + n.x * 1.55, y: q.y + n.y * 1.55 };
    return wewnatrz(start, pas) ? promien(start, n.x, n.y, pas) + 0.05 : 0;
  });
  const dodatnie = glebokosci.filter((g) => g > 0);
  return dodatnie.length >= 2 ? Math.min(...dodatnie) : undefined;
}
