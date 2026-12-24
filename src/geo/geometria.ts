import {
  areaD,
  areaPathsD,
  differenceD,
  EndType,
  FillRule,
  inflatePathsD,
  intersectD,
  JoinType,
  type PathsD,
  simplifyPathD,
  unionD,
} from 'clipper2-ts';

/**
 * Geometria płaska w metrach (układ lokalny: x na wschód, y na północ).
 * Pierścień nie powtarza pierwszego punktu na końcu. W zbiorze pierścieni obrys zewnętrzny
 * biegnie przeciwnie do ruchu wskazówek zegara, a otwory zgodnie z nim.
 */
export interface Punkt {
  x: number;
  y: number;
}
export type Pierscien = Punkt[];
export type Obszar = Pierscien[];

/** Dokładność działań na wielokątach: 4 miejsca po przecinku, czyli 0,1 mm. */
const PREC = 4;
const LUK = 0.01;

const doPunktow = (p: PathsD): Obszar => p.map((r) => r.map(({ x, y }) => ({ x, y })));

export const pole = (o: Obszar): number => Math.abs(areaPathsD(o));
export const polePierscienia = (r: Pierscien): number => Math.abs(areaD(r));

export const roznica = (a: Obszar, b: Obszar): Obszar =>
  b.length ? doPunktow(differenceD(a, b, FillRule.NonZero, PREC)) : a;
export const przeciecie = (a: Obszar, b: Obszar): Obszar => doPunktow(intersectD(a, b, FillRule.NonZero, PREC));
export const suma = (a: Obszar): Obszar => doPunktow(unionD(a, FillRule.NonZero, PREC));

/** Odsunięcie krawędzi wielokąta: dodatnie na zewnątrz, ujemne do środka. */
export const odsun = (o: Obszar, d: number, ostre = true): Obszar =>
  o.length === 0
    ? []
    : doPunktow(inflatePathsD(o, d, ostre ? JoinType.Miter : JoinType.Round, EndType.Polygon, 3, PREC, LUK));

/**
 * Sumuje wielokąty i skleja szczeliny węższe niż `szczelina`. Sąsiednie działki miewają w danych
 * granice rozjechane o kilka centymetrów i bez tego między nimi zostałaby fałszywa granica.
 */
export function scal(o: Obszar, szczelina = 0.3): Obszar {
  if (o.length < 2) return o;
  const s = inflatePathsD(
    unionD(o, FillRule.NonZero, PREC),
    szczelina / 2,
    JoinType.Miter,
    EndType.Polygon,
    12,
    PREC,
    LUK,
  );
  const w = inflatePathsD(s, -szczelina / 2, JoinType.Miter, EndType.Polygon, 12, PREC, LUK);
  // Otwory do 1 m² to resztki po szczelinach, a nie cudze działki.
  return doPunktow(w).filter((r) => areaD(r) > 0 || areaD(r) < -1);
}

/** Dzieli obszar na części, które się nie stykają. Otwory zostają przy swoim obrysie. */
export function rozdziel(o: Obszar): Obszar[] {
  const zewnetrzne = o.filter((r) => areaD(r) > 0);
  const otwory = o.filter((r) => areaD(r) < 0);
  return zewnetrzne
    .map((z) => [z, ...otwory.filter((q) => q[0] && wewnatrz(q[0], [z]))])
    .sort((a, b) => pole(b) - pole(a));
}

/** Wszystkie punkty bliżej niż `d` od łamanej (zaokrąglone końce). */
export const otoczLinie = (linia: Punkt[], d: number): Obszar =>
  linia.length < 2 || d <= 0 ? [] : doPunktow(inflatePathsD([linia], d, JoinType.Round, EndType.Round, 2, PREC, LUK));

export const obwod = (r: Pierscien): number =>
  r.reduce((s, p, i) => s + odleglosc(p, r[(i + 1) % r.length] as Punkt), 0);

export const odleglosc = (a: Punkt, b: Punkt): number => Math.hypot(a.x - b.x, a.y - b.y);

export interface Prostokat {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function ramka(punkty: Iterable<Punkt>): Prostokat {
  const r = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of punkty) {
    if (p.x < r.minX) r.minX = p.x;
    if (p.y < r.minY) r.minY = p.y;
    if (p.x > r.maxX) r.maxX = p.x;
    if (p.y > r.maxY) r.maxY = p.y;
  }
  return r;
}

/** Części łamanej, które leżą w prostokącie (metoda Lianga i Barsky'ego). */
export function przytnijLinie(l: Punkt[], r: Prostokat): Punkt[][] {
  const wynik: Punkt[][] = [];
  let biezaca: Punkt[] | null = null;
  for (let i = 1; i < l.length; i++) {
    const [a, b] = [l[i - 1] as Punkt, l[i] as Punkt];
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    let [t0, t1] = [0, 1];
    for (const [p, q] of [
      [-dx, a.x - r.minX],
      [dx, r.maxX - a.x],
      [-dy, a.y - r.minY],
      [dy, r.maxY - a.y],
    ] as const) {
      if (p < 0) t0 = Math.max(t0, q / p);
      else if (p > 0) t1 = Math.min(t1, q / p);
      else if (q < 0) t1 = -1;
    }
    if (t0 >= t1) {
      biezaca = null;
      continue;
    }
    const w = (t: number): Punkt => (t === 0 ? a : t === 1 ? b : { x: a.x + dx * t, y: a.y + dy * t });
    if (biezaca && t0 === 0) biezaca.push(w(t1));
    else {
      biezaca = [w(t0), w(t1)];
      wynik.push(biezaca);
    }
    if (t1 < 1) biezaca = null;
  }
  return wynik;
}

export const ramkaObszaru = (o: Obszar): Prostokat => ramka(o.flat());

export function srodekCiezkosci(o: Obszar): Punkt {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (const r of o) {
    for (let i = 0; i < r.length; i++) {
      const p = r[i] as Punkt;
      const q = r[(i + 1) % r.length] as Punkt;
      const k = p.x * q.y - q.x * p.y;
      a += k;
      cx += (p.x + q.x) * k;
      cy += (p.y + q.y) * k;
    }
  }
  if (Math.abs(a) < 1e-9) {
    const b = ramkaObszaru(o);
    return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  }
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Parzystość przecięć działa też dla obszarów z otworami. */
export function wewnatrz(p: Punkt, o: Obszar): boolean {
  let w = false;
  for (const r of o) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const a = r[i] as Punkt;
      const b = r[j] as Punkt;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) w = !w;
    }
  }
  return w;
}

export function odlegloscOdOdcinka(p: Punkt, a: Punkt, b: Punkt): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Odległość punktu od brzegu obszaru (0 na brzegu, dodatnia także w środku). */
export function odlegloscOdBrzegu(p: Punkt, o: Obszar): number {
  let m = Infinity;
  for (const r of o)
    for (let i = 0; i < r.length; i++)
      m = Math.min(m, odlegloscOdOdcinka(p, r[i] as Punkt, r[(i + 1) % r.length] as Punkt));
  return m;
}

/** Najmniejsza odległość między dwoma obszarami; 0, gdy się stykają lub nakładają. */
export function odlegloscObszarow(a: Obszar, b: Obszar): number {
  if (a.length === 0 || b.length === 0) return Infinity;
  if (a[0]?.[0] && wewnatrz(a[0][0], b)) return 0;
  if (b[0]?.[0] && wewnatrz(b[0][0], a)) return 0;
  if (pole(przeciecie(a, b)) > 1e-6) return 0;
  let m = Infinity;
  for (const r of a) for (const p of r) m = Math.min(m, odlegloscOdBrzegu(p, b));
  for (const r of b) for (const p of r) m = Math.min(m, odlegloscOdBrzegu(p, a));
  return m;
}

export function obroc(p: Punkt, kat: number, srodek: Punkt = { x: 0, y: 0 }): Punkt {
  const c = Math.cos(kat);
  const s = Math.sin(kat);
  const x = p.x - srodek.x;
  const y = p.y - srodek.y;
  return { x: srodek.x + x * c - y * s, y: srodek.y + x * s + y * c };
}
export const obrocObszar = (o: Obszar, kat: number, srodek?: Punkt): Obszar =>
  o.map((r) => r.map((p) => obroc(p, kat, srodek)));

export const prostokat = (x0: number, y0: number, x1: number, y1: number): Pierscien => [
  { x: x0, y: y0 },
  { x: x1, y: y0 },
  { x: x1, y: y1 },
  { x: x0, y: y1 },
];

/** Usuwa punkty współliniowe i drobne załamania (domyślnie poniżej 5 cm). */
export function uprosc(r: Pierscien, eps = 0.05): Pierscien {
  if (r.length <= 4) return r;
  const u = simplifyPathD(r, eps).map(({ x, y }) => ({ x, y }));
  return u.length >= 3 ? u : r;
}

/** Porządkuje kierunek: obrys przeciwnie do ruchu wskazówek zegara. */
export const naLewo = (r: Pierscien): Pierscien => (areaD(r) < 0 ? [...r].reverse() : r);

/**
 * Przedziały osi x, w których cały pas o wysokości `glebokosc` od `y0` mieści się w obszarze.
 * Dokładnie: odejmujemy obszar od pasa i rzutujemy to, co zostało, na oś x.
 */
export function przedzialyPasa(o: Obszar, y0: number, glebokosc: number): [number, number][] {
  const b = ramkaObszaru(o);
  if (y0 < b.minY - 1e-6 || y0 + glebokosc > b.maxY + 1e-6) return [];
  const zle = roznica([prostokat(b.minX - 1, y0, b.maxX + 1, y0 + glebokosc)], o)
    .filter((r) => areaD(r) > 1e-4)
    .map((r) => {
      const q = ramka(r);
      return [q.minX, q.maxX] as [number, number];
    })
    .sort((p, q) => p[0] - q[0]);
  const wynik: [number, number][] = [];
  let x = b.minX;
  for (const [a, c] of zle) {
    if (a > x + 1e-6) wynik.push([x, a]);
    x = Math.max(x, c);
  }
  if (x < b.maxX - 1e-6) wynik.push([x, b.maxX]);
  return wynik;
}

/** Czy w obszarze zmieści się kwadrat o boku `bok` przy dowolnym obrocie (co 3°)? */
export function zmiesciKwadrat(o: Obszar, bok: number): boolean {
  if (pole(o) < bok * bok) return false;
  for (let st = 0; st < 90; st += 3) {
    const q = obrocObszar(o, (st * Math.PI) / 180);
    const b = ramkaObszaru(q);
    for (let y = b.minY; y + bok <= b.maxY + 1e-6; y += 0.5)
      if (przedzialyPasa(q, y, bok).some(([a, c]) => c - a >= bok - 1e-6)) return true;
  }
  return false;
}

/** Punkt wewnątrz obszaru możliwie daleko od brzegu (do etykiet i zapytań punktowych). */
export function punktWewnetrzny(o: Obszar, krok = 0): Punkt {
  const b = ramkaObszaru(o);
  const k = krok || Math.max(0.5, Math.max(b.maxX - b.minX, b.maxY - b.minY) / 40);
  let naj: Punkt = srodekCiezkosci(o);
  let d = wewnatrz(naj, o) ? odlegloscOdBrzegu(naj, o) : -1;
  for (let x = b.minX + k / 2; x < b.maxX; x += k)
    for (let y = b.minY + k / 2; y < b.maxY; y += k) {
      const p = { x, y };
      if (!wewnatrz(p, o)) continue;
      const e = odlegloscOdBrzegu(p, o);
      if (e > d) {
        d = e;
        naj = p;
      }
    }
  return naj;
}

/** Odległość, w jakiej promień z `p` w kierunku (dx, dy) trafia w brzeg obszaru; Infinity, gdy nie trafia. */
export function promien(p: Punkt, dx: number, dy: number, o: Obszar): number {
  let m = Infinity;
  for (const r of o)
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Punkt;
      const b = r[(i + 1) % r.length] as Punkt;
      const ex = b.x - a.x;
      const ey = b.y - a.y;
      const w = dx * ey - dy * ex;
      if (Math.abs(w) < 1e-12) continue;
      const t = ((a.x - p.x) * ey - (a.y - p.y) * ex) / w;
      const u = ((a.x - p.x) * dy - (a.y - p.y) * dx) / w;
      if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 && t < m) m = t;
    }
  return m;
}

export const zaokr = (v: number, miejsc = 0): number => {
  const k = 10 ** miejsc;
  return Math.round(v * k) / k;
};
