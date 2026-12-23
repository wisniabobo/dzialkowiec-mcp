import { type Dzialka, doPuwg } from '../geo/dzialka.js';
import { type Punkt, ramkaObszaru, wewnatrz } from '../geo/geometria.js';
import { adres, GODZINA, tekst } from './http.js';

export interface Uksztaltowanie {
  min: number;
  max: number;
  /** Średni spadek [%] i kierunek, w którym teren opada (wektor, x = wschód). */
  spadek: number;
  opadaKu: { x: number; y: number };
  punktow: number;
}

/** Wysokości z numerycznego modelu terenu GUGiK w siatce punktów na działce i płaszczyzna najlepiej do nich dopasowana. */
export async function uksztaltowanie(d: Dzialka): Promise<Uksztaltowanie | null> {
  const b = ramkaObszaru(d.obrys);
  const k = Math.max(4, Math.max(b.maxX - b.minX, b.maxY - b.minY) / 7);
  const punkty: Punkt[] = [];
  for (let x = b.minX + k / 2; x < b.maxX; x += k)
    for (let y = b.minY + k / 2; y < b.maxY; y += k) if (wewnatrz({ x, y }, d.obrys)) punkty.push({ x, y });
  if (punkty.length < 3) return null;
  const lista = punkty
    .slice(0, 60)
    .map((p) => doPuwg(d, p))
    .map((p) => `${p.y.toFixed(1)} ${p.x.toFixed(1)}`)
    .join(',');
  const t = await tekst(adres('https://services.gugik.gov.pl/nmt/', { request: 'GetHByPointList', list: lista }), {
    zrodlo: 'Model terenu (GUGiK)',
    waznosc: 24 * GODZINA,
  });
  const h = t
    .trim()
    .split(',')
    .map((w) => Number(w.trim().split(/\s+/)[2]));
  const dane = punkty
    .slice(0, 60)
    .flatMap((p, i) => (Number.isFinite(h[i]) && (h[i] as number) > -20 ? [{ ...p, z: h[i] as number }] : []));
  return dane.length >= 3 ? dopasujPlaszczyzne(dane) : null;
}

export function dopasujPlaszczyzne(p: { x: number; y: number; z: number }[]): Uksztaltowanie {
  const n = p.length;
  const s = (f: (q: { x: number; y: number; z: number }) => number) => p.reduce((a, q) => a + f(q), 0) / n;
  const [mx, my, mz] = [s((q) => q.x), s((q) => q.y), s((q) => q.z)];
  const xx = s((q) => (q.x - mx) ** 2);
  const yy = s((q) => (q.y - my) ** 2);
  const xy = s((q) => (q.x - mx) * (q.y - my));
  const xz = s((q) => (q.x - mx) * (q.z - mz));
  const yz = s((q) => (q.y - my) * (q.z - mz));
  const w = xx * yy - xy * xy;
  const a = Math.abs(w) < 1e-9 ? 0 : (xz * yy - yz * xy) / w;
  const b = Math.abs(w) < 1e-9 ? 0 : (yz * xx - xz * xy) / w;
  const z = p.map((q) => q.z);
  return {
    min: Math.min(...z),
    max: Math.max(...z),
    spadek: Math.hypot(a, b) * 100,
    opadaKu: { x: -a, y: -b },
    punktow: n,
  };
}
