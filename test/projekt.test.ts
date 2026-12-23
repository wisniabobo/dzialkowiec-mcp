import { describe, expect, it } from 'vitest';
import { czytajDxf, zapiszDxf } from '../src/cad/dxf.js';
import { odczytajProjekt } from '../src/cad/projekt.js';
import type { RysunekCad } from '../src/cad/rysunek.js';
import { ocenProjekt, policzChlonnosc, type ZapytanieChlonnosci } from '../src/engine/chlonnosc.js';
import { dzialkaZObrysow } from '../src/geo/dzialka.js';
import { type Pierscien, pole, prostokat } from '../src/geo/geometria.js';
import { z92Na2000 } from '../src/geo/puwg.js';

const dzialka = dzialkaZObrysow([prostokat(566_480, 238_840, 566_540, 238_900)]);
for (const b of dzialka.boki) b.sasiedztwo = b.strona === 'południe' ? 'droga' : 'niezabudowana';
const zapytanie: ZapytanieChlonnosci = {
  dzialka,
  zabudowa: 'wielorodzinna',
  ustalenia: { intensywnosc: 1.2, zielen: 0.3, wysokosc: 14, miejscNaMieszkanie: 1.2 },
  otoczenie: { budynki: [], drogi: [] },
  szerokosc: 50.02,
  dlugosc: 19.9,
};

/** Rysunek „od architekta”: budynek w PL-2000, na warstwie o podanej nazwie. */
function rysunek(r: Pierscien, warstwa = 'A-BUDYNEK', h?: number): RysunekCad {
  return {
    tytul: '',
    uklad: '',
    warstwy: [
      { nazwa: warstwa, kolor: 5 },
      { nazwa: 'GRANICE', kolor: 1 },
    ],
    elementy: [
      {
        t: 'linia',
        w: warstwa,
        zamknieta: true,
        h,
        p: r.map((p) => {
          const q = z92Na2000(p, 7);
          return [q.x, q.y];
        }),
      },
    ],
  };
}
const oceń = (r: RysunekCad, kondygnacje: number, warstwa?: string) => {
  const p = odczytajProjekt(czytajDxf(zapiszDxf(r)), dzialka, warstwa);
  const w = ocenProjekt(zapytanie, p.budynki, kondygnacje).warianty[0];
  if (!w) throw new Error('brak oceny');
  return { p, w, zle: w.kontrole.filter((k) => k.status === 'niespełnione').map((k) => k.nazwa) };
};

describe('projekt architekta z pliku DXF', () => {
  it('trafia na właściwe miejsce i zachowuje powierzchnię', () => {
    const { p, w, zle } = oceń(rysunek(prostokat(566_490, 238_846, 566_530, 238_860), 'A-BUDYNEK', 13), 4);
    expect(p.uklad).toBe('EPSG:2178');
    expect(p.kondygnacje).toBe(4);
    expect(pole(p.budynki)).toBeCloseTo(560, 0);
    expect(w.powierzchnie.calkowita).toBeCloseTo(2240, -1);
    expect(zle).toEqual([]);
  });

  it('wykrywa budynek 2 m od granicy i przekroczoną intensywność', () => {
    const { zle } = oceń(rysunek(prostokat(566_482, 238_850, 566_532, 238_890)), 4);
    expect(zle).toContain('Odległość od granic');
    expect(zle).toContain('Intensywność');
  });

  it('własny DXF narzędzia wraca z tym samym PUM', () => {
    const nasz = policzChlonnosc(zapytanie).warianty[0];
    if (!nasz) throw new Error('brak wariantu');
    const naPuwg = (r: Pierscien) => r.map((p) => ({ x: p.x + dzialka.poczatek.x, y: p.y + dzialka.poczatek.y }));
    const { w } = oceń(rysunek(naPuwg(nasz.bryly[0]?.rzut ?? [])), nasz.bryly[0]?.kondygnacje ?? 4);
    const razem = nasz.powierzchnie.pum / nasz.bryly.length;
    expect(Math.abs(w.powierzchnie.pum / razem - 1)).toBeLessThan(0.03);
  });

  it('nie zgaduje: pyta o warstwę, układ albo właściwą działkę', () => {
    const r = rysunek(prostokat(566_490, 238_846, 566_530, 238_860), 'WARSTWA_1');
    expect(() => odczytajProjekt(r, dzialka)).toThrow('WARSTWA_1');
    expect(odczytajProjekt(r, dzialka, 'warstwa_1').budynki).toHaveLength(1);
    const bezUkladu: RysunekCad = {
      ...r,
      elementy: [
        {
          t: 'linia',
          w: 'BUDYNEK',
          p: [
            [0, 0],
            [20, 0],
            [20, 12],
            [0, 12],
          ],
          zamknieta: true,
        },
      ],
    };
    expect(() => odczytajProjekt(bezUkladu, dzialka)).toThrow('PL-2000');
    expect(() => odczytajProjekt(rysunek(prostokat(567_490, 238_846, 567_530, 238_860)), dzialka)).toThrow(
      /ok\. (9|10)\d\d m od tej działki/,
    );
  });
});
