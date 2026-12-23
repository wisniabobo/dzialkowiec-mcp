import { describe, expect, it } from 'vitest';
import { policzChlonnosc } from '../src/engine/chlonnosc.js';
import { dzialkaZObrysow, kompleksy } from '../src/geo/dzialka.js';
import { type Pierscien, prostokat } from '../src/geo/geometria.js';

/** Pas `ile` działek o wymiarach szer × dl, z opcjonalną szczeliną w danych. */
const pas = (ile: number, szer: number, dl: number, szczelina = 0): Pierscien[] =>
  Array.from({ length: ile }, (_, i) =>
    prostokat(500_000 + i * (szer + szczelina), 300_000, 500_000 + i * (szer + szczelina) + szer, 300_000 + dl),
  );

describe('wiele działek naraz', () => {
  it('10 działek po 1 arze to jeden teren 10 arów bez granic w środku', () => {
    const razem = dzialkaZObrysow(pas(10, 4, 25));
    expect(razem.powierzchnia).toBeCloseTo(1000, 0);
    expect(razem.obrys).toHaveLength(1);
    expect(razem.boki).toHaveLength(4);
  });

  it('daje to samo co jedna działka o tym samym obrysie', () => {
    const licz = (o: Pierscien[]) => {
      const dzialka = dzialkaZObrysow(o);
      for (const b of dzialka.boki) if (b.strona === 'południe') b.sasiedztwo = 'droga';
      return policzChlonnosc({
        dzialka,
        zabudowa: 'wielorodzinna',
        ustalenia: { intensywnosc: 1.2, zielen: 0.25, wysokosc: 14 },
        otoczenie: { budynki: [], drogi: [] },
        szerokosc: 52,
        dlugosc: 21,
      }).warianty[0]?.powierzchnie.pum;
    };
    const jedna = licz([prostokat(500_000, 300_000, 500_060, 300_040)]);
    expect(jedna).toBeGreaterThan(500);
    expect(licz(pas(10, 6, 40))).toBeCloseTo(jedna as number, 0);
    expect(licz(pas(240, 0.25, 40))).toBeCloseTo(jedna as number, 0);
  });

  it('szczelina 5 cm w danych nie jest granicą, a droga 6 m już tak', () => {
    const zeSzczelina = dzialkaZObrysow(pas(10, 4, 25, 0.05));
    expect(zeSzczelina.obrys).toHaveLength(1);
    expect(zeSzczelina.boki).toHaveLength(4);
    expect(zeSzczelina.powierzchnia).toBeCloseTo(40.45 * 25, 0);
    expect(kompleksy(dzialkaZObrysow(pas(3, 30, 40, 6)))).toHaveLength(3);
  });

  it('tysiąc działek skleja się w jedną w ułamku sekundy', () => {
    const siatka = Array.from({ length: 1000 }, (_, i) => {
      const [x, y] = [500_000 + (i % 40) * 2.5, 300_000 + Math.floor(i / 40) * 4];
      return prostokat(x, y, x + 2.5, y + 4);
    });
    const t = performance.now();
    const razem = dzialkaZObrysow(siatka);
    expect(performance.now() - t).toBeLessThan(1000);
    expect(razem.powierzchnia).toBeCloseTo(10_000, 0);
    expect(razem.boki).toHaveLength(4);
  });

  it('każda osobna część zachowuje swoje boki i pole', () => {
    const d = dzialkaZObrysow([...pas(2, 20, 30), prostokat(500_060, 300_000, 500_080, 300_030)]);
    const [a, b] = kompleksy(d);
    expect(a?.powierzchnia).toBeCloseTo(1200, 0);
    expect(b?.powierzchnia).toBeCloseTo(600, 0);
    expect((a?.boki.length ?? 0) + (b?.boki.length ?? 0)).toBe(d.boki.length);
    expect(new Set(d.boki.map((x) => x.id)).size).toBe(8);
  });

  it('działka w środku, której nie podano, zostaje otworem', () => {
    const pierscien = [
      prostokat(0, 0, 60, 20),
      prostokat(0, 40, 60, 60),
      prostokat(0, 20, 20, 40),
      prostokat(40, 20, 60, 40),
    ].map((r) => r.map((p) => ({ x: p.x + 500_000, y: p.y + 300_000 })));
    const d = dzialkaZObrysow(pierscien);
    expect(d.obrys).toHaveLength(2);
    expect(d.powierzchnia).toBeCloseTo(3200, 0);
    expect(kompleksy(d)).toHaveLength(1);
  });
});
