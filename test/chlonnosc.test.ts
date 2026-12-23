import { describe, expect, it } from 'vitest';
import { policzChlonnosc, wystajePozaDzialke } from '../src/engine/chlonnosc.js';
import { odsuniecie } from '../src/engine/obszar.js';
import { daneBryly, powierzchnieBryly } from '../src/engine/pum.js';
import type { Ustalenia, Wariant, Zabudowa } from '../src/engine/typy.js';
import { type Dzialka, dzialkaZObrysow } from '../src/geo/dzialka.js';
import {
  odlegloscObszarow,
  type Pierscien,
  pole,
  polePierscienia,
  prostokat,
  przeciecie,
  suma,
} from '../src/geo/geometria.js';
import * as WT from '../src/law/wt.js';

const dzialka = (r: Pierscien): Dzialka => {
  const d = dzialkaZObrysow([r]);
  d.boki.forEach((b, i) => {
    b.sasiedztwo = i === 0 ? 'droga' : 'niezabudowana';
  });
  return d;
};
const licz = (
  r: Pierscien,
  zabudowa: Zabudowa,
  ustalenia: Ustalenia,
  budynki: Parameters<typeof policzChlonnosc>[0]['otoczenie']['budynki'] = [],
) =>
  policzChlonnosc({
    dzialka: dzialka(r),
    zabudowa,
    ustalenia,
    otoczenie: { budynki, drogi: [] },
    szerokosc: 52.2,
    dlugosc: 19,
  });

describe('model powierzchni', () => {
  it('suma składników daje powierzchnię całkowitą', () => {
    for (const parterUslugowy of [false, true])
      for (const podziemie of [false, true]) {
        const p = powierzchnieBryly(daneBryly([prostokat(0, 0, 36, 14)], 14, 4), {
          zabudowa: 'wielorodzinna',
          podziemie,
          parterUslugowy,
        });
        const razem = p.pum + p.uslugi + p.scianyZewnetrzne + p.komunikacja + p.pomocnicze + p.przegrody;
        expect(razem).toBeCloseTo(p.calkowita, 6);
      }
  });

  it('udział PUM w powierzchni całkowitej mieści się w tym, co spotyka się w praktyce', () => {
    for (const L of [18, 24, 36, 60]) {
      const p = powierzchnieBryly(daneBryly([prostokat(0, 0, L, 14)], 14, 4), {
        zabudowa: 'wielorodzinna',
        podziemie: true,
        parterUslugowy: false,
      });
      expect(p.pum / p.calkowita).toBeGreaterThan(0.66);
      expect(p.pum / p.calkowita).toBeLessThan(0.78);
    }
  });
});

/** Warunki, które muszą być prawdziwe dla każdego wariantu na każdej działce. */
function sprawdz(d: Dzialka, w: Wariant, u: Ustalenia, zabudowa: Zabudowa) {
  const A = d.powierzchnia;
  const wielorodzinny = zabudowa === 'wielorodzinna';
  expect(wystajePozaDzialke(w, d)).toBeLessThan(0.1);
  if (u.intensywnosc) expect(w.powierzchnie.calkowita).toBeLessThanOrEqual(u.intensywnosc * A * 1.0001);
  if (u.zabudowa) expect(w.powierzchnie.zabudowy).toBeLessThanOrEqual(u.zabudowa * A * 1.0001);
  if (u.wysokosc) for (const b of w.bryly) expect(b.wysokosc).toBeLessThanOrEqual(u.wysokosc);
  const maks = w.id === 'MAKS';
  for (const bok of d.boki) {
    const n = w.bryly[0]?.kondygnacje ?? 1;
    const zOknami = odsuniecie(bok, { kondygnacje: n, wielorodzinny, przyDrodze: maks }).metry;
    const bezOkien = bok.sasiedztwo === 'droga' ? zOknami : wielorodzinny && n > 4 ? 4 : 3;
    for (let i = 1; i < bok.punkty.length; i++) {
      const [a, b] = [bok.punkty[i - 1], bok.punkty[i]] as [Pierscien[0], Pierscien[0]];
      for (const q of w.bryly) {
        expect(odlegloscObszarow([q.rzut], [[a, b, b]])).toBeGreaterThan((maks ? bezOkien : zOknami) - 0.05);
        if (!maks) continue;
        // Długa elewacja ma okna, więc zwrócona w stronę granicy musi trzymać pełną odległość.
        q.rzut.forEach((p, j) => {
          const k = q.rzut[(j + 1) % q.rzut.length] as Pierscien[0];
          const [L, M] = [Math.hypot(k.x - p.x, k.y - p.y), Math.hypot(b.x - a.x, b.y - a.y)];
          const rownolegla = Math.abs((k.x - p.x) * (b.x - a.x) + (k.y - p.y) * (b.y - a.y)) > 0.95 * L * M;
          if (L > q.glebokosc + 1 && rownolegla)
            expect(odlegloscObszarow([[p, k, k]], [[a, b, b]])).toBeGreaterThan(zOknami - 0.05);
        });
      }
    }
  }
  const stanowiska = w.teren.parkingi.flatMap((p) => p.stanowiska);
  for (const s of stanowiska) expect(polePierscienia(s)).toBeCloseTo(12.5, 3);
  if (stanowiska.length) {
    expect(pole(suma(stanowiska))).toBeCloseTo(stanowiska.length * 12.5, 1);
    for (const q of w.bryly) expect(pole(przeciecie(stanowiska, [q.rzut]))).toBeLessThan(0.01);
    if (wielorodzinny)
      for (const q of w.bryly)
        expect(
          odlegloscObszarow(
            stanowiska.map((s) => s),
            [q.rzut],
          ),
        ).toBeGreaterThan(6.4);
  }
  if (w.teren.placZabaw) {
    expect(polePierscienia(w.teren.placZabaw)).toBeGreaterThanOrEqual(WT.placZabaw(w.mieszkania) - 0.5);
    for (const q of w.bryly)
      expect(odlegloscObszarow([w.teren.placZabaw], [q.rzut])).toBeGreaterThan(WT.PLAC_ZABAW_ODLEGLOSC - 1);
  }
  const { zielenGrunt, utwardzone, zabudowa: pz } = w.bilans;
  expect(zielenGrunt + utwardzone + pz).toBeLessThanOrEqual(A * 1.001);
}

describe('chłonność', () => {
  it('działka 60 × 80 m, intensywność 1,2: limit jest wykorzystany co do metra', () => {
    const w = licz(prostokat(0, 0, 60, 80), 'wielorodzinna', {
      intensywnosc: 1.2,
      zabudowa: 0.35,
      wysokosc: 16,
      miejscNaMieszkanie: 1.2,
    });
    const v = w.warianty[0] as Wariant;
    expect(v.powierzchnie.calkowita).toBeCloseTo(1.2 * 4800, -1);
    expect(v.ogranicza).toBe('intensywność zabudowy');
    expect(w.dzwignie[0]?.zmiana).toContain('intensywność');
    expect(w.warianty.map((x) => x.nazwa)).toContain('Parking na terenie');
  });

  it('sąsiad z oknami odsuwa budynek na co najmniej 8 m', () => {
    const sasiad = { rzut: [prostokat(-14, 30, -2, 42)], wysokosc: 7, mieszkalny: true, wysokoscZ: 'dane' as const };
    const d = dzialka(prostokat(0, 0, 50, 70));
    // Układ lokalny działki ma zero w jej środku.
    const lokalny = {
      ...sasiad,
      rzut: sasiad.rzut.map((r) => r.map((p) => ({ x: p.x - d.poczatek.x, y: p.y - d.poczatek.y }))),
    };
    const w = policzChlonnosc({
      dzialka: d,
      zabudowa: 'wielorodzinna',
      ustalenia: { intensywnosc: 1, wysokosc: 13 },
      otoczenie: { budynki: [lokalny], drogi: [] },
      szerokosc: 52,
      dlugosc: 19,
    });
    expect(w.warianty.length).toBeGreaterThan(0);
    for (const v of w.warianty)
      for (const b of v.bryly) expect(odlegloscObszarow([b.rzut], lokalny.rzut)).toBeGreaterThan(7.95);
  });

  it('za mała działka: brak wariantu i jasna informacja', () => {
    const w = licz(prostokat(0, 0, 12, 20), 'wielorodzinna', { wysokosc: 12 });
    expect(w.warianty).toHaveLength(0);
    expect(w.uwagi.join(' ')).toContain('nie mieści się żaden budynek');
  });

  it('brak ustaleń planu jest nazwany wprost, a nie przemilczany', () => {
    const w = licz(prostokat(0, 0, 50, 60), 'wielorodzinna', {});
    expect(w.uwagi.join(' ')).toContain('Nie podano limitu intensywności ani powierzchni zabudowy');
    expect(w.parametry.filter((p) => p.pochodzenie === 'założenie').length).toBeGreaterThan(1);
    expect(w.parametry.find((p) => p.nazwa.startsWith('Powierzchnia biologicznie'))?.pochodzenie).toBe('przepis');
  });
});

describe('własności na losowych działkach', () => {
  let ziarno = 20261223;
  const los = (a: number, b: number) => {
    ziarno = (ziarno * 1103515245 + 12345) % 2147483648;
    return a + (ziarno / 2147483648) * (b - a);
  };
  const typy: Zabudowa[] = ['wielorodzinna', 'szeregowa', 'blizniacza', 'jednorodzinna'];
  const przypadki = Array.from({ length: 12 }, (_, i) => {
    const n = 4 + (i % 3);
    const [rx, ry] = [los(22, 60), los(22, 60)];
    const obrys = Array.from({ length: n }, (_, k) => {
      const kat = ((k + los(-0.18, 0.18)) / n) * 2 * Math.PI;
      return { x: 5e5 + rx * Math.cos(kat), y: 5e5 + ry * Math.sin(kat) };
    });
    const u: Ustalenia = {
      intensywnosc: los(0.4, 2),
      zabudowa: los(0.2, 0.5),
      zielen: los(0.2, 0.5),
      wysokosc: los(8, 22),
    };
    return { nr: i, zabudowa: typy[i % 4] as Zabudowa, obrys, u };
  });
  it.each(przypadki)('przypadek $nr ($zabudowa)', ({ obrys, u, zabudowa }) => {
    const w = licz(obrys, zabudowa, u);
    for (const v of w.warianty) sprawdz(w.dzialka, v, u, zabudowa);
  });
});
