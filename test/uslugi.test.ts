import { describe, expect, it } from 'vitest';
import { policzChlonnosc, wystajePozaDzialke } from '../src/engine/chlonnosc.js';
import type { BudynekSasiada, Ustalenia, Wariant, Zabudowa } from '../src/engine/typy.js';
import { dzialkaZObrysow } from '../src/geo/dzialka.js';
import { odlegloscObszarow, pole, prostokat, przeciecie } from '../src/geo/geometria.js';

function licz(szer: number, gl: number, zabudowa: Zabudowa, ustalenia: Ustalenia = {}, budynki: BudynekSasiada[] = []) {
  const dzialka = dzialkaZObrysow([prostokat(500_000, 300_000, 500_000 + szer, 300_000 + gl)]);
  for (const b of dzialka.boki) b.sasiedztwo = b.strona === 'południe' ? 'droga' : 'niezabudowana';
  const w = policzChlonnosc({
    dzialka,
    zabudowa,
    ustalenia,
    otoczenie: { budynki, drogi: [] },
    szerokosc: 52,
    dlugosc: 19,
  });
  return { w, v: w.warianty[0] as Wariant, dzialka };
}
const niezgodne = (v: Wariant) => v.kontrole.filter((k) => k.status === 'niespełnione').map((k) => k.nazwa);

describe('hala magazynowa', () => {
  const dom: BudynekSasiada = {
    rzut: [prostokat(-20, 112, -5, 124)],
    wysokosc: 8,
    mieszkalny: true,
    wysokoscZ: 'dane',
  };

  it('stoi co najmniej 30 m od cudzego domu', () => {
    const { v } = licz(150, 200, 'magazynowa', { zabudowa: 0.6, zielen: 0.15 }, [dom]);
    for (const b of v.bryly) expect(odlegloscObszarow([b.rzut], dom.rzut)).toBeGreaterThan(29.9);
    expect(v.powierzchnie.uslugi).toBeGreaterThan(12_000);
    expect(v.powierzchnie.pum).toBe(0);
    expect(v.kontrole.map((k) => k.nazwa)).toContain('Decyzja środowiskowa');
    expect(niezgodne(v)).toEqual([]);
  });

  it('ma przy dokach plac 35 m, który nie wchodzi na halę ani za działkę', () => {
    const { v, dzialka } = licz(150, 200, 'magazynowa', { zabudowa: 0.6 });
    for (const b of v.bryly) {
      expect(b.plac).toBeDefined();
      const plac = [b.plac ?? []];
      expect(pole(przeciecie(plac, [b.rzut]))).toBeLessThan(0.5);
      expect(pole(przeciecie(plac, dzialka.obrys))).toBeCloseTo(pole(plac), 0);
      const krotszy =
        pole(plac) /
        Math.max(
          ...b.rzut.map((p, i) => Math.hypot(p.x - (b.rzut[(i + 1) % 4]?.x ?? 0), p.y - (b.rzut[(i + 1) % 4]?.y ?? 0))),
        );
      expect(krotszy).toBeGreaterThan(19.9);
    }
  });

  it('na małej działce plac jest od strony drogi, bo na tył ciężarówka nie wjedzie', () => {
    const { v } = licz(60, 60, 'magazynowa');
    const srodek = (r: { y: number }[]) => r.reduce((s, p) => s + p.y, 0) / r.length;
    expect(srodek(v.bryly[0]?.plac ?? [])).toBeLessThan(srodek(v.bryly[0]?.rzut ?? []));
  });

  it('na 1600 m² uczciwie mówi, że się nie mieści', () => {
    expect(licz(40, 40, 'magazynowa').w.warianty).toHaveLength(0);
  });
});

describe('biura i handel', () => {
  it('biurowiec liczy powierzchnię najmu i miejsca od niej, bez placu zabaw i słońca', () => {
    const { v } = licz(50, 60, 'biurowa', { intensywnosc: 2, wysokosc: 20, miejscNa100m2: 2 });
    expect(v.powierzchnie.calkowita).toBeLessThanOrEqual(2 * 3000 * 1.001);
    expect(v.stanowiska.wymagane).toBe(Math.ceil((v.powierzchnie.uslugi / 100) * 2 - 1e-9));
    const nazwy = v.kontrole.map((k) => k.nazwa);
    expect(nazwy).toContain('Winda');
    expect(nazwy).not.toContain('Plac zabaw');
    expect(nazwy).not.toContain('Nasłonecznienie mieszkań');
    expect(niezgodne(v)).toEqual([]);
  });

  it('sklep ponad 2000 m² ostrzega, że wymaga planu miejscowego', () => {
    const { v } = licz(100, 120, 'handlowa', { zielen: 0.15 });
    expect(v.powierzchnie.uslugi).toBeGreaterThan(2000);
    expect(v.kontrole.find((k) => k.nazwa === 'Handel wielkopowierzchniowy')?.podstawa).toContain('art. 14 ust. 6a');
  });

  it.each([
    ['biurowa', 45, 70],
    ['handlowa', 70, 90],
    ['magazynowa', 120, 160],
  ] as const)('%s nie wychodzi poza działkę i mieści swoje auta', (zabudowa, a, b) => {
    const { v, dzialka } = licz(a, b, zabudowa);
    expect(wystajePozaDzialke(v, dzialka)).toBeLessThan(0.1);
    expect(v.stanowiska.naziemne + v.stanowiska.podziemne).toBeGreaterThanOrEqual(v.stanowiska.wymagane);
  });
});
