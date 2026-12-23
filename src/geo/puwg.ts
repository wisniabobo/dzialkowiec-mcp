import type { Punkt } from './geometria.js';

/**
 * Polskie układy współrzędnych ↔ współrzędne geograficzne: PUWG 1992 (EPSG:2180), w którym udostępnia dane
 * GUGiK, i PL-2000 (EPSG:2176–2179), w którym są mapy do celów projektowych. Odwzorowanie poprzeczne Merkatora
 * na elipsoidzie GRS80, szeregi Krügera do n⁴ (błąd poniżej milimetra w granicach Polski).
 */
const a = 6378137;
const fl = 1 / 298.257222101;
const n = fl / (2 - fl);
const A = (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
interface Uklad {
  k0: number;
  /** Południk osiowy [°] i przesunięcia początku układu [m]. */
  poludnik: number;
  fe: number;
  fn: number;
}
const PUWG92: Uklad = { k0: 0.9993, poludnik: 19, fe: 500_000, fn: -5_300_000 };
/** Strefa 5–8 układu PL-2000; południk osiowy to trzykrotność numeru. */
const pl2000 = (strefa: number): Uklad => ({
  k0: 0.999923,
  poludnik: strefa * 3,
  fe: strefa * 1_000_000 + 500_000,
  fn: 0,
});
const e = Math.sqrt(fl * (2 - fl));

const alfa = [
  n / 2 - (2 / 3) * n ** 2 + (5 / 16) * n ** 3 + (41 / 180) * n ** 4,
  (13 / 48) * n ** 2 - (3 / 5) * n ** 3 + (557 / 1440) * n ** 4,
  (61 / 240) * n ** 3 - (103 / 140) * n ** 4,
  (49561 / 161280) * n ** 4,
];
const beta = [
  n / 2 - (2 / 3) * n ** 2 + (37 / 96) * n ** 3 - (1 / 360) * n ** 4,
  (1 / 48) * n ** 2 + (1 / 15) * n ** 3 - (437 / 1440) * n ** 4,
  (17 / 480) * n ** 3 - (37 / 840) * n ** 4,
  (4397 / 161280) * n ** 4,
];

function rzutuj(u: Uklad, dlugosc: number, szerokosc: number): Punkt {
  const fi = (szerokosc * Math.PI) / 180;
  const dl = ((dlugosc - u.poludnik) * Math.PI) / 180;
  const t = Math.sinh(Math.atanh(Math.sin(fi)) - e * Math.atanh(e * Math.sin(fi)));
  const xi = Math.atan2(t, Math.cos(dl));
  const eta = Math.atanh(Math.sin(dl) / Math.sqrt(1 + t * t));
  let X = xi;
  let Y = eta;
  alfa.forEach((k, i) => {
    const j = 2 * (i + 1);
    X += k * Math.sin(j * xi) * Math.cosh(j * eta);
    Y += k * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  return { x: u.fe + u.k0 * A * Y, y: u.fn + u.k0 * A * X };
}

function odwroc(u: Uklad, p: Punkt): { dlugosc: number; szerokosc: number } {
  const X = (p.y - u.fn) / (u.k0 * A);
  const Y = (p.x - u.fe) / (u.k0 * A);
  let xi = X;
  let eta = Y;
  beta.forEach((k, i) => {
    const j = 2 * (i + 1);
    xi -= k * Math.sin(j * X) * Math.cosh(j * Y);
    eta -= k * Math.cos(j * X) * Math.sinh(j * Y);
  });
  const chi = Math.asin(Math.sin(xi) / Math.cosh(eta));
  const lam = Math.atan2(Math.sinh(eta), Math.cos(xi));
  // Szerokość izometryczna → geodezyjna metodą iteracyjną.
  const q = Math.atanh(Math.sin(chi));
  let fi = chi;
  for (let i = 0; i < 8; i++) fi = Math.asin(Math.tanh(q + e * Math.atanh(e * Math.sin(fi))));
  return { dlugosc: (lam * 180) / Math.PI + u.poludnik, szerokosc: (fi * 180) / Math.PI };
}

/** Długość i szerokość geograficzna [°] → PUWG 1992, { x: wschód, y: północ } [m]. */
export const naPuwg = (dlugosc: number, szerokosc: number): Punkt => rzutuj(PUWG92, dlugosc, szerokosc);
/** PUWG 1992 [m] → długość i szerokość geograficzna [°]. */
export const zPuwg92 = (p: Punkt) => odwroc(PUWG92, p);

/** Strefa PL-2000 dla długości geograficznej: 5 (zachód) do 8 (wschód). */
export const strefa2000 = (dlugosc: number): number => Math.min(8, Math.max(5, Math.round(dlugosc / 3)));
export const epsg2000 = (strefa: number): string => `EPSG:${2171 + strefa}`;
/** PUWG 1992 → PL-2000 w podanej strefie. */
export function z92Na2000(p: Punkt, strefa: number): Punkt {
  const g = zPuwg92(p);
  return rzutuj(pl2000(strefa), g.dlugosc, g.szerokosc);
}
/** PL-2000 → PUWG 1992; strefę zdradza pierwsza cyfra współrzędnej wschodniej. */
export function z2000Na92(p: Punkt): Punkt {
  const g = odwroc(pl2000(Math.floor(p.x / 1_000_000)), p);
  return naPuwg(g.dlugosc, g.szerokosc);
}

/**
 * W jakim układzie są współrzędne z cudzego rysunku. Geodeci zapisują czasem x = północ, y = wschód,
 * więc sprawdzamy obie kolejności.
 */
export function rozpoznajUklad(p: Punkt): { nazwa: string; na92: (q: Punkt) => Punkt } | null {
  const w2000 = (q: Punkt) => q.x > 5_300_000 && q.x < 8_800_000 && q.y > 5_400_000 && q.y < 6_100_000;
  const zamien = (q: Punkt): Punkt => ({ x: q.y, y: q.x });
  // Obie współrzędne PL-2000 mają siedem cyfr; wschodnia zaczyna się od numeru strefy, a jej reszta to okolice 500 000.
  const wschodnia = (v: number) => Math.abs((v % 1_000_000) - 500_000) < 130_000 && v > 5_300_000 && v < 8_800_000;
  if (w2000(p) && wschodnia(p.x)) return { nazwa: epsg2000(Math.floor(p.x / 1_000_000)), na92: z2000Na92 };
  if (w2000(zamien(p)) && wschodnia(p.y))
    return { nazwa: epsg2000(Math.floor(p.y / 1_000_000)), na92: (q) => z2000Na92(zamien(q)) };
  if (wPolsce(p)) return { nazwa: 'EPSG:2180', na92: (q) => q };
  return wPolsce(zamien(p)) ? { nazwa: 'EPSG:2180', na92: zamien } : null;
}

export const wPolsce = (p: Punkt): boolean => p.x > 160_000 && p.x < 870_000 && p.y > 125_000 && p.y < 800_000;
