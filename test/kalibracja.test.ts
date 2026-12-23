import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  type DaneBryly,
  DOKLADNOSC,
  DOKLADNOSC_DOMOW,
  MODEL,
  poOdsunieciu,
  powierzchnieBryly,
} from '../src/engine/pum.js';
import { WZORCE } from '../src/engine/wzorce.js';

/**
 * Model PUM na próbce prawdziwych polskich bloków (test/dane/budynki.csv): wymiary z BDOT10k,
 * suma powierzchni lokali z Rejestru Cen Nieruchomości. Żadnych wartości dobranych pod test.
 */
interface Budynek {
  n: number;
  rzut: number;
  obwod: number;
  lokale: number;
}
const budynki: Budynek[] = readFileSync(new URL('./dane/budynki.csv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((l) => {
    const [n, rzut, obwod, , lokale] = l.split(';').map(Number) as [number, number, number, number, number];
    return { n, rzut, obwod, lokale };
  });

/** Prostokąt o tym samym polu i obwodzie co rzut: dla litery L jego krótszy bok to szerokość skrzydła. */
function dane({ n, rzut, obwod }: Budynek): DaneBryly {
  const d = obwod ** 2 - 16 * rzut;
  const trakt = d > 0 ? (obwod - Math.sqrt(d)) / 4 : Math.sqrt(rzut);
  const t = MODEL.scianaZewnetrzna;
  const gora = poOdsunieciu(rzut, obwod, MODEL.cofniecie);
  return {
    rzut,
    netto: poOdsunieciu(rzut, obwod, t),
    dlugosc: rzut / trakt,
    kondygnacje: n,
    ostatnia:
      n >= MODEL.cofnietaOd ? { rzut: gora, netto: poOdsunieciu(gora, obwod - 8 * MODEL.cofniecie, t) } : undefined,
  };
}

const kwantyl = (v: number[], p: number) => [...v].sort((a, b) => a - b)[Math.floor(p * (v.length - 1))] as number;
const bledy = (z: Budynek[], oszczedny = false) =>
  z.map((b) => {
    const w = powierzchnieBryly(dane(b), {
      zabudowa: 'wielorodzinna',
      podziemie: true,
      parterUslugowy: false,
      oszczedny,
    });
    return w.pum / b.lokale - 1;
  });

describe('model PUM na prawdziwych budynkach', () => {
  it('próbka jest duża i nie zawiera położenia budynków', () => {
    expect(budynki).toHaveLength(DOKLADNOSC.budynkow);
    expect(readFileSync(new URL('./dane/budynki.csv', import.meta.url), 'utf8')).not.toMatch(/_BUD|\d{6}_\d/);
  });

  it('nie zawyża ani nie zaniża, a błąd jest taki, jaki podajemy ludziom', () => {
    const b = bledy(budynki);
    console.log(
      `obciążenie ${(kwantyl(b, 0.5) * 100).toFixed(1)}%, typowy błąd ${(kwantyl(b.map(Math.abs), 0.5) * 100).toFixed(1)}%, 2/3 budynków poniżej ${(kwantyl(b.map(Math.abs), 2 / 3) * 100).toFixed(1)}%`,
    );
    expect(Math.abs(kwantyl(b, 0.5))).toBeLessThan(0.02);
    expect(kwantyl(b.map(Math.abs), 0.5)).toBeLessThan(DOKLADNOSC.typowyBlad);
    expect(kwantyl(b.map(Math.abs), 2 / 3)).toBeLessThan(DOKLADNOSC.dwieTrzecie);
  });

  it.each([
    [3, 3],
    [4, 4],
    [5, 6],
    [7, 10],
  ])('trzyma się prawdy także osobno dla %i–%i kondygnacji', (od, doo) => {
    const g = budynki.filter((b) => b.n >= od && b.n <= doo);
    const b = bledy(g);
    console.log(`${od}-${doo}: ${g.length} budynków, obciążenie ${(kwantyl(b, 0.5) * 100).toFixed(1)}%`);
    expect(Math.abs(kwantyl(b, 0.5))).toBeLessThan(0.07);
  });

  it('oszczędny rzut wariantu maksymalnego mieści się w tym, co naprawdę się buduje', () => {
    // Ma dawać więcej niż połowa budynków, ale mniej niż najlepsze 10%.
    const b = bledy(
      budynki.filter((x) => x.n >= 3 && x.n <= 6),
      true,
    );
    const lepsze = b.filter((x) => x < 0).length / b.length;
    console.log(`tyle samo lub więcej ma ${(lepsze * 100).toFixed(0)}% budynków`);
    expect(lepsze).toBeGreaterThan(0.1);
    expect(lepsze).toBeLessThan(0.4);
  });
});

describe('model powierzchni domów na prawdziwych domach', () => {
  const domy = readFileSync(new URL('./dane/domy.csv', import.meta.url), 'utf8')
    .trim()
    .split('\n')
    .slice(1)
    .map((l) => l.split(';').map(Number) as [number, number, number, number, number]);

  it('2000 nowych domów piętrowych: mediana błędu bliska zera, a typowy błąd taki, jaki podajemy', () => {
    const b = domy.map(([n, rzut, obwod, m2]) => {
      const netto = poOdsunieciu(rzut, obwod, MODEL.scianaZewnetrzna);
      const w = powierzchnieBryly(
        { rzut, netto, dlugosc: Math.sqrt(rzut), kondygnacje: n, lokale: 1 },
        { zabudowa: 'jednorodzinna', podziemie: false, parterUslugowy: false },
      );
      return w.pum / m2 - 1;
    });
    const bezwzgledne = b.map(Math.abs);
    console.log(
      `domy: obciążenie ${(kwantyl(b, 0.5) * 100).toFixed(1)}%, typowy błąd ${(kwantyl(bezwzgledne, 0.5) * 100).toFixed(1)}%, 2/3 poniżej ${(kwantyl(bezwzgledne, 2 / 3) * 100).toFixed(1)}%`,
    );
    expect(domy).toHaveLength(DOKLADNOSC_DOMOW.budynkow);
    expect(Math.abs(kwantyl(b, 0.5))).toBeLessThan(0.03);
    expect(kwantyl(bezwzgledne, 0.5)).toBeLessThan(DOKLADNOSC_DOMOW.typowyBlad);
    expect(kwantyl(bezwzgledne, 2 / 3)).toBeLessThan(DOKLADNOSC_DOMOW.dwieTrzecie);
  });
});

describe('budynki użytkowe', () => {
  it.each([
    ['biurowa', 16.5, 40, 5],
    ['handlowa', 22, 45, 1],
    ['magazynowa', 48, 100, 1],
  ] as const)(
    '%s: udział powierzchni użytkowej mieści się w środkowej połowie polskich budynków',
    (zabudowa, g, L, n) => {
      const rzut = g * L;
      const p = powierzchnieBryly(
        { rzut, netto: poOdsunieciu(rzut, 2 * (g + L), MODEL.scianaZewnetrzna), dlugosc: L, kondygnacje: n },
        { zabudowa, podziemie: false, parterUslugowy: false },
      );
      const [, q25, , q75] = WZORCE.uzytkowe[zabudowa].sprawnosc as [number, number, number, number, number];
      console.log(`${zabudowa}: model ${(p.uslugi / p.calkowita).toFixed(3)}, w Polsce ${q25}–${q75}`);
      expect(p.uslugi / p.calkowita).toBeGreaterThan(q25);
      expect(p.uslugi / p.calkowita).toBeLessThan(q75);
    },
  );
});
