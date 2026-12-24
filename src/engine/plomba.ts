import type { Dzialka } from '../geo/dzialka.js';
import { type Obszar, odleglosc, odlegloscOdOdcinka, type Pierscien, type Punkt } from '../geo/geometria.js';
import type { BudynekSasiada } from './typy.js';

/**
 * Ściana sąsiada stojąca w granicy działki. Wolno się do niej dobudować, jeśli nowa ściana przylega do niej na
 * całej swojej długości (§ 11 ust. 3 pkt 2), a że musi to być ściana oddzielenia przeciwpożarowego (§ 284 ust. 3),
 * nie trzeba od niej zachowywać 8 m (§ 283 ust. 1).
 */
export interface ScianaWGranicy {
  bok: string;
  sasiad: BudynekSasiada;
  /** Odcinek granicy, na którym stoi. */
  od: Punkt;
  doo: Punkt;
  /** Kierunek tego odcinka [rad]. */
  kat: number;
}

/** Obrysy w ewidencji i granice działek rozjeżdżają się o tyle [m]. */
const LUZ = 0.4;
/** Krótsze zetknięcia to narożniki i wykusze, do których nikt się nie dobuduje [m]. */
const MIN_STYK = 5;

export function scianyWGranicy(d: Dzialka, sasiedzi: BudynekSasiada[]): ScianaWGranicy[] {
  const wynik: ScianaWGranicy[] = [];
  for (const b of d.boki) {
    if (b.sasiedztwo === 'droga' || b.sasiedztwo === 'teren') continue;
    for (let i = 1; i < b.punkty.length; i++) {
      const p = b.punkty[i - 1] as Punkt;
      const k = b.punkty[i] as Punkt;
      const L = odleglosc(p, k);
      if (L < MIN_STYK) continue;
      const u = { x: (k.x - p.x) / L, y: (k.y - p.y) / L };
      for (const sasiad of sasiedzi) {
        // Kawałki ścian leżące na granicy, w metrach od jej początku; uskoki obrysu dzielą jedną ścianę na kilka.
        const kawalki: [number, number][] = [];
        for (const r of sasiad.rzut)
          for (const [j, a] of r.entries()) {
            const c = r[(j + 1) % r.length] as Punkt;
            if (odlegloscOdProstej(a, p, u) > LUZ || odlegloscOdProstej(c, p, u) > LUZ) continue;
            const [s, t] = [wzdluz(a, p, u), wzdluz(c, p, u)].sort((x, y) => x - y) as [number, number];
            const [od, doo] = [Math.max(0, s), Math.min(L, t)];
            if (doo - od > 0.3) kawalki.push([od, doo]);
          }
        kawalki.sort((x, y) => x[0] - y[0]);
        const scalone: [number, number][] = [];
        for (const [od, doo] of kawalki) {
          const o = scalone.at(-1);
          if (o && od <= o[1] + 0.6) o[1] = Math.max(o[1], doo);
          else scalone.push([od, doo]);
        }
        for (const [od, doo] of scalone)
          if (doo - od >= MIN_STYK)
            wynik.push({
              bok: b.id,
              sasiad,
              od: { x: p.x + u.x * od, y: p.y + u.y * od },
              doo: { x: p.x + u.x * doo, y: p.y + u.y * doo },
              kat: Math.atan2(u.y, u.x),
            });
      }
    }
  }
  return wynik;
}

const wzdluz = (q: Punkt, p: Punkt, u: Punkt) => (q.x - p.x) * u.x + (q.y - p.y) * u.y;
const odlegloscOdProstej = (q: Punkt, p: Punkt, u: Punkt) => Math.abs((q.x - p.x) * u.y - (q.y - p.y) * u.x);

/** Pas prostopadły do granicy, w którym nowa ściana szczytowa ma za plecami ścianę sąsiada. */
export function pasPrzyScianie(s: ScianaWGranicy): Pierscien {
  // Granica biegnie w lewo, więc wnętrze działki jest po lewej. Kilkanaście centymetrów w obie strony na styk.
  const n = { x: -Math.sin(s.kat), y: Math.cos(s.kat) };
  const daleko = 200;
  return [
    { x: s.od.x - n.x, y: s.od.y - n.y },
    { x: s.doo.x - n.x, y: s.doo.y - n.y },
    { x: s.doo.x + n.x * daleko, y: s.doo.y + n.y * daleko },
    { x: s.od.x + n.x * daleko, y: s.od.y + n.y * daleko },
  ];
}

/** Pojedyncze ściany i pary naprzeciw siebie: plomba może wypełnić lukę między dwoma domami. */
export function zestawyScian(s: ScianaWGranicy[]): ScianaWGranicy[][] {
  const pary = s.flatMap((a, i) =>
    s
      .slice(i + 1)
      .filter((b) => b.bok !== a.bok && Math.cos(a.kat - b.kat) < -0.98)
      .map((b) => [a, b]),
  );
  return [...pary.slice(0, 6), ...s.slice(0, 6).map((a) => [a])];
}

/** Czy budynek przylega do tej ściany: cały jego szczyt leży na jej odcinku granicy. */
export function przylega(rzut: Pierscien, s: ScianaWGranicy): boolean {
  return rzut.some((p, i) => {
    const k = rzut[(i + 1) % rzut.length] as Punkt;
    return (
      odleglosc(p, k) >= MIN_STYK &&
      odlegloscOdOdcinka(p, s.od, s.doo) < LUZ + 0.2 &&
      odlegloscOdOdcinka(k, s.od, s.doo) < LUZ + 0.2
    );
  });
}

export const pasyScian = (s: ScianaWGranicy[]): Obszar[] => s.map((x) => [pasPrzyScianie(x)]);
