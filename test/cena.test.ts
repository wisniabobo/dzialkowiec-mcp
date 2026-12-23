import { describe, expect, it } from 'vitest';
import type { Transakcja } from '../src/data/transakcje.js';
import { cenaGruntuDlaInwestora, podobne, przedzialCeny } from '../src/engine/cena.js';

const t = (powierzchnia: number, zaMetr: number): Transakcja => ({
  data: '2026-05-01',
  cena: powierzchnia * zaMetr,
  powierzchnia,
  zaMetr,
  odleglosc: 400,
  rynek: '',
  opis: '',
});

describe('szacunek ceny (tylko na prośbę)', () => {
  it('bierze środkową połowę z podobnych działek i zaokrągla do dwóch cyfr', () => {
    const lista = [100, 200, 300, 400, 500].map((c) => t(1000, c));
    const p = przedzialCeny(lista, 1234);
    expect(p?.ile).toBe(5);
    expect(p?.zaMetr).toEqual({ dolny: 200, srodek: 300, gorny: 400 });
    expect(p?.calosc).toEqual({ dolny: 250_000, gorny: 490_000 });
  });

  it('nie porównuje działki budowlanej z polem ani z garażem', () => {
    const lista = [t(1000, 300), t(1100, 310), t(900, 290), t(50_000, 8), t(25, 4000)];
    expect(podobne(lista, 1000)).toHaveLength(3);
    expect(przedzialCeny(lista, 1000)).toBeNull();
  });

  it('pomija oczywiste pomyłki w rejestrze', () => {
    const lista = [300, 310, 320, 330, 340, 1, 99_000].map((c) => t(1000, c));
    expect(podobne(lista, 1000).map((x) => x.zaMetr)).toEqual([300, 310, 320, 330, 340]);
  });

  it('rachunek dewelopera: przychód minus marża minus koszty', () => {
    expect(cenaGruntuDlaInwestora({ powierzchnia: 1000, cenaM2: 12_000, kosztM2: 8000, marza: 0.2 })).toBe(1_600_000);
    expect(cenaGruntuDlaInwestora({ powierzchnia: 1000, cenaM2: 9000, kosztM2: 8000, marza: 0.2 })).toBeLessThan(0);
  });
});
