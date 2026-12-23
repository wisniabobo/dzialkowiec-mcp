import { describe, expect, it } from 'vitest';
import { rozbijObreb, rozwinWybor, skrocDzialki } from '../src/data/wybor.js';

const P = '141201_1.0001.';

describe('wybór wielu działek', () => {
  it('przyjmuje jeden identyfikator, także z arkuszem mapy', () => {
    expect(rozwinWybor(`${P}6509`)?.wprost).toEqual([`${P}6509`]);
    expect(rozwinWybor('026401_1.0021.AR_1.29/2')?.wprost).toEqual(['026401_1.0021.AR_1.29/2']);
  });

  it('po pierwszym identyfikatorze wystarczą same numery', () => {
    expect(rozwinWybor(`${P}6509, 6510, 6511/2 i 6512`)?.wprost).toEqual(
      ['6509', '6510', '6511/2', '6512'].map((n) => P + n),
    );
    const dwaObreby = rozwinWybor(`${P}1, 2; 141201_1.0002.7, 8`);
    expect(dwaObreby?.wprost).toEqual([`${P}1`, `${P}2`, '141201_1.0002.7', '141201_1.0002.8']);
  });

  it('rozwija zakresy w każdym zapisie', () => {
    expect(rozwinWybor(`${P}6509-6512`)?.zakres).toEqual(['6509', '6510', '6511', '6512'].map((n) => P + n));
    expect(rozwinWybor(`${P}123/1 – 123/3`)?.zakres).toEqual(['123/1', '123/2', '123/3'].map((n) => P + n));
    expect(rozwinWybor(`${P}123/1-3`)?.zakres).toEqual(['123/1', '123/2', '123/3'].map((n) => P + n));
    expect(rozwinWybor(`działki nr od ${P}7 do 9`)?.zakres).toEqual(['7', '8', '9'].map((n) => P + n));
    expect(rozwinWybor(`${P}7-${P}9`)?.zakres).toHaveLength(3);
  });

  it('tysiąc działek po podziale to jeden krótki zapis', () => {
    const w = rozwinWybor(`${P}123/1-123/1000`);
    expect(w?.zakres).toHaveLength(1000);
    expect(skrocDzialki(w?.zakres ?? [])).toBe(`${P}123/1-123/1000`);
    expect(rozwinWybor(`${P}123/*`)?.podzialy).toEqual([`${P}123`]);
  });

  it('nie bierze adresu za działki', () => {
    expect(rozwinWybor('Warszawa, Światowida 47')).toBeNull();
    expect(rozwinWybor('Kraków, Długa 1-3')).toBeNull();
    expect(rozwinWybor('')).toBeNull();
  });

  it('wyjaśnia, czemu zakresu nie da się rozwinąć', () => {
    expect(() => rozwinWybor(`${P}20-10`)).toThrow('większy od ostatniego');
    expect(() => rozwinWybor(`${P}1-999999`)).toThrow('ponad 5000');
    expect(() => rozwinWybor(`${P}12/1-13/4`)).toThrow('wypisać osobno');
  });

  it('czyta nazwę obrębu z listą numerów', () => {
    expect(rozbijObreb('Krzewina 134, 135-140')).toEqual({
      nazwa: 'Krzewina',
      pierwszy: '134',
      numery: '134, 135-140',
    });
    expect(rozbijObreb('Nowa Wieś działki 12/3 i 12/4')).toMatchObject({ nazwa: 'Nowa Wieś', pierwszy: '12/3' });
    expect(rozwinWybor('134, 135-137', P)?.zakres).toHaveLength(3);
  });

  it('skrót wraca do tego samego zbioru', () => {
    const idy = ['6509', '6510', '6511', '6513', '12/1', '12/2', '12/4', '9'].map((n) => P + n);
    const s = skrocDzialki(idy);
    expect(s).toBe(`${P}9, 12/1, 12/2, 12/4, 6509-6511, 6513`);
    const w = rozwinWybor(s);
    expect([...(w?.wprost ?? []), ...(w?.zakres ?? [])].sort()).toEqual([...idy].sort());
  });
});
