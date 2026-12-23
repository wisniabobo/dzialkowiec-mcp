import type { Punkt } from './geometria.js';

/**
 * PUWG 1992 (EPSG:2180) ↔ współrzędne geograficzne. Odwzorowanie poprzeczne Merkatora na elipsoidzie
 * GRS80, szeregi Krügera do n⁴ (błąd poniżej milimetra w granicach Polski).
 */
const a = 6378137;
const fl = 1 / 298.257222101;
const n = fl / (2 - fl);
const A = (a / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
const K0 = 0.9993;
const L0 = (19 * Math.PI) / 180;
const FE = 500000;
const FN = -5300000;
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

/** Długość i szerokość geograficzna [°] → { x: wschód, y: północ } [m]. */
export function naPuwg(dlugosc: number, szerokosc: number): Punkt {
  const fi = (szerokosc * Math.PI) / 180;
  const dl = (dlugosc * Math.PI) / 180 - L0;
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
  return { x: FE + K0 * A * Y, y: FN + K0 * A * X };
}

/** { x: wschód, y: północ } [m] → długość i szerokość geograficzna [°]. */
export function zPuwg92(p: Punkt): { dlugosc: number; szerokosc: number } {
  const X = (p.y - FN) / (K0 * A);
  const Y = (p.x - FE) / (K0 * A);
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
  return { dlugosc: ((lam + L0) * 180) / Math.PI, szerokosc: (fi * 180) / Math.PI };
}

export const wPolsce = (p: Punkt): boolean => p.x > 160_000 && p.x < 870_000 && p.y > 125_000 && p.y < 800_000;
