import { describe, expect, it } from 'vitest';
import { kondygnacjeZWysokosci, wysokoscBudynku } from '../src/engine/bilans.js';
import * as WT from '../src/law/wt.js';

// Wartości przepisane z Dz.U. 2026 poz. 1579. Test pilnuje, żeby nikt nie wrócił do starych WT z 2002 r.
describe('warunki techniczne 2026', () => {
  it.each([
    [4, true, true, 4],
    [4, true, false, 3],
    [5, true, true, 5],
    [5, true, false, 4],
    [6, false, true, 4],
  ])('§ 11: %i kond., blok %s, okna %s → %i m', (kondygnacje, wielorodzinny, okna, m) => {
    expect(WT.odlegloscOdGranicy({ kondygnacje, wielorodzinny, okna })).toBe(m);
  });

  it.each([
    [20, 0],
    [21, 21],
    [50, 50],
    [51, 50],
    [100, 50],
    [101, 50.5],
    [300, 150],
    [301, 200],
  ])('§ 33: %i mieszkań → plac zabaw %f m²', (mieszkan, m2) => {
    expect(WT.placZabaw(mieszkan)).toBe(m2);
  });

  it('§ 16: grupa ponad 10 miejsc ma większe odległości', () => {
    expect([WT.parkingOdOkna(10), WT.parkingOdOkna(11)]).toEqual([7, 10]);
    expect([WT.parkingOdGranicy(10), WT.parkingOdGranicy(11)]).toEqual([3, 6]);
  });

  it('§ 32: 30% zieleni, 20% w zabudowie śródmiejskiej', () => {
    expect([WT.minimalnaZielen(false), WT.minimalnaZielen(true)]).toEqual([0.3, 0.2]);
  });

  it('§ 49: winda od trzech kondygnacji', () => {
    expect([WT.czyWinda(2), WT.czyWinda(3)]).toEqual([false, true]);
  });

  it('art. 43 u.d.p.: odległości od jezdni', () => {
    expect(WT.odlegloscOdJezdni('gminna', true)).toBe(6);
    expect(WT.odlegloscOdJezdni('wojewodzka', false)).toBe(20);
    expect(WT.odlegloscOdJezdni('krajowa', true)).toBe(10);
  });
});

describe('wysokość a kondygnacje', () => {
  it('liczba kondygnacji nigdy nie daje budynku wyższego niż limit', () => {
    for (let h = 5; h <= 55; h += 0.5) {
      const p = { wysokoscKondygnacji: 3, maks: false };
      const n = kondygnacjeZWysokosci(h, p);
      expect(wysokoscBudynku(n, p)).toBeLessThanOrEqual(h + 1e-9);
      expect(wysokoscBudynku(n + 1, p)).toBeGreaterThan(h);
    }
  });
});
