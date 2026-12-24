import { describe, expect, it } from 'vitest';
import { boki, dzialkaZObrysow, ksztalt } from '../src/geo/dzialka.js';
import {
  obrocObszar,
  odlegloscObszarow,
  odsun,
  otoczLinie,
  pole,
  polePierscienia,
  promien,
  prostokat,
  przedzialyPasa,
  przytnijLinie,
  roznica,
  wewnatrz,
  zmiesciKwadrat,
} from '../src/geo/geometria.js';
import { obrysyZKonturow, wygladz } from '../src/geo/wektoryzacja.js';

const L = [
  { x: 0, y: 0 },
  { x: 40, y: 0 },
  { x: 40, y: 20 },
  { x: 20, y: 20 },
  { x: 20, y: 50 },
  { x: 0, y: 50 },
];

describe('działania na obszarach', () => {
  it('odsunięcie od jednego boku zabiera dokładnie pas o zadanej szerokości', () => {
    const d = [prostokat(0, 0, 40, 30)];
    const pas = otoczLinie(
      [
        { x: 0, y: 0 },
        { x: 40, y: 0 },
      ],
      4,
    );
    expect(pole(roznica(d, pas))).toBeCloseTo(40 * 26, 6);
  });

  it('odsunięcie do środka prostokąta', () => {
    expect(pole(odsun([prostokat(0, 0, 20, 10)], -0.45))).toBeCloseTo(19.1 * 9.1, 4);
  });

  it('odległość między obszarami', () => {
    expect(odlegloscObszarow([prostokat(0, 0, 10, 10)], [prostokat(18, 0, 20, 5)])).toBeCloseTo(8, 9);
    expect(odlegloscObszarow([prostokat(0, 0, 10, 10)], [prostokat(5, 5, 20, 20)])).toBe(0);
    expect(odlegloscObszarow([prostokat(0, 0, 100, 100)], [prostokat(40, 40, 50, 50)])).toBe(0);
  });

  it('otwór nie należy do obszaru', () => {
    const zOtworem = roznica([prostokat(0, 0, 30, 30)], [prostokat(10, 10, 20, 20)]);
    expect(wewnatrz({ x: 15, y: 15 }, zOtworem)).toBe(false);
    expect(wewnatrz({ x: 5, y: 15 }, zOtworem)).toBe(true);
  });

  it('promień trafia w najbliższą ścianę', () => {
    expect(promien({ x: -5, y: 5 }, 1, 0, [prostokat(0, 0, 10, 10)])).toBeCloseTo(5, 9);
    expect(promien({ x: -5, y: 50 }, 1, 0, [prostokat(0, 0, 10, 10)])).toBe(Infinity);
  });
});

describe('pasy zabudowy', () => {
  it('na działce w kształcie L pas skraca się tam, gdzie kończy się szersza część', () => {
    expect(przedzialyPasa([L], 5, 12)).toEqual([[0, 40]]);
    const wyzej = przedzialyPasa([L], 15, 12);
    expect(wyzej).toHaveLength(1);
    expect(wyzej[0]?.[1]).toBeCloseTo(20, 3);
  });

  it('kwadrat 16 × 16 m: rozstrzyga o prawie do budowy przy granicy', () => {
    expect(zmiesciKwadrat([prostokat(0, 0, 15.9, 60)], 16)).toBe(false);
    expect(zmiesciKwadrat([prostokat(0, 0, 16.2, 60)], 16)).toBe(true);
    expect(zmiesciKwadrat(obrocObszar([prostokat(0, 0, 17, 30)], Math.PI / 4), 16)).toBe(true);
  });
});

describe('działka', () => {
  it('skleja odcinki jednej granicy w bok i podaje stronę świata', () => {
    const d = dzialkaZObrysow([
      [
        { x: 600000, y: 480000 },
        { x: 600020, y: 480000.2 },
        { x: 600040, y: 480000 },
        { x: 600040, y: 480030 },
        { x: 600000, y: 480030 },
      ],
    ]);
    expect(d.boki.map((b) => b.id)).toEqual(['A', 'B', 'C', 'D']);
    expect(d.boki.map((b) => b.strona)).toEqual(['południe', 'wschód', 'północ', 'zachód']);
    expect(d.boki[0]?.dlugosc).toBeCloseTo(40, 1);
  });

  it('kierunek obrysu nie ma znaczenia', () => {
    const r = [...L].reverse().map((p) => ({ x: p.x + 5e5, y: p.y + 5e5 }));
    expect(dzialkaZObrysow([r]).powierzchnia).toBeCloseTo(1400, 6);
    expect(boki([L])).toHaveLength(6);
  });

  it('łączy sąsiadujące działki w jeden teren', () => {
    const d = dzialkaZObrysow([prostokat(0, 0, 20, 40), prostokat(20, 0, 45, 40)]);
    expect(d.obrys).toHaveLength(1);
    expect(d.powierzchnia).toBeCloseTo(1800, 3);
  });

  it('kształt: wymiary i regularność', () => {
    const k = ksztalt(obrocObszar([prostokat(0, 0, 60, 25)], 0.4));
    expect(k.dlugosc).toBeCloseTo(60, 3);
    expect(k.szerokosc).toBeCloseTo(25, 3);
    expect(k.regularnosc).toBeCloseTo(1, 3);
  });
});

describe('odtwarzanie obrysów z obrazu', () => {
  it('prostokąt i sąsiad ze wspólną ścianą to dwa osobne budynki', () => {
    const [w, h] = [120, 90];
    const linia = new Uint8Array(w * h);
    const rysuj = (x0: number, y0: number, x1: number, y1: number) => {
      for (let x = x0; x <= x1; x++) for (const y of [y0, y1]) linia[y * w + x] = 1;
      for (let y = y0; y <= y1; y++) for (const x of [x0, x1]) linia[y * w + x] = 1;
    };
    rysuj(10, 10, 50, 40);
    rysuj(50, 10, 90, 40);
    rysuj(100, 80, 104, 84);
    const o = obrysyZKonturow(linia, w, h, 50);
    expect(o).toHaveLength(2);
    for (const r of o) {
      const g = wygladz(r, 1.2);
      expect(g).toHaveLength(4);
      expect(polePierscienia(g)).toBeCloseTo(39 * 29, 0);
    }
  });

  it('ukośna ściana po wygładzeniu nie ma schodków', () => {
    const n = 200;
    const linia = new Uint8Array(n * n);
    const wierzcholki = [
      { x: 40, y: 60 },
      { x: 150, y: 30 },
      { x: 165, y: 90 },
      { x: 55, y: 120 },
    ];
    wierzcholki.forEach((a, i) => {
      const b = wierzcholki[(i + 1) % 4] as (typeof wierzcholki)[0];
      for (let t = 0; t <= 1; t += 0.001) {
        const [x, y] = [Math.round(a.x + (b.x - a.x) * t), Math.round(a.y + (b.y - a.y) * t)];
        linia[y * n + x] = 1;
        linia[y * n + x + 1] = 1;
      }
    });
    const [r] = obrysyZKonturow(linia, n, n, 100);
    const g = wygladz(r as { x: number; y: number }[], 2);
    expect(g.length).toBeLessThanOrEqual(6);
    expect(Math.abs(polePierscienia(g) - polePierscienia(wierzcholki))).toBeLessThan(400);
  });
});

describe('linie przycięte do kadru', () => {
  const kadr = { minX: 0, minY: 0, maxX: 100, maxY: 50 };
  it('zostawia tylko widoczne części, także gdy droga wychodzi i wraca', () => {
    const [a, b] = przytnijLinie(
      [
        { x: -5000, y: 25 },
        { x: 50, y: 25 },
        { x: 50, y: 900 },
        { x: 80, y: 900 },
        { x: 80, y: -3000 },
      ],
      kadr,
    );
    expect(a).toEqual([
      { x: 0, y: 25 },
      { x: 50, y: 25 },
      { x: 50, y: 50 },
    ]);
    expect(b).toEqual([
      { x: 80, y: 50 },
      { x: 80, y: 0 },
    ]);
  });
  it('linia w całości poza kadrem znika, a w środku zostaje bez zmian', () => {
    expect(
      przytnijLinie(
        [
          { x: -10, y: -10 },
          { x: 200, y: -10 },
        ],
        kadr,
      ),
    ).toEqual([]);
    const l = [
      { x: 1, y: 1 },
      { x: 5, y: 9 },
      { x: 7, y: 3 },
    ];
    expect(przytnijLinie(l, kadr)).toEqual([l]);
  });
});
