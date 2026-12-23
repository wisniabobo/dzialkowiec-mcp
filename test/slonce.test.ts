import { describe, expect, it } from 'vitest';
import {
  godzinySlonca,
  przesloniete,
  przeszkoda,
  punktyElewacji,
  sloncePodczasRownonocy,
  zbieznoscPuwg,
} from '../src/engine/slonce.js';
import { prostokat } from '../src/geo/geometria.js';

const slonce = sloncePodczasRownonocy(52);
const okno = { x: 0, y: 0 };
const N = { x: 0, y: 1 };
const S = { x: 0, y: -1 };
const E = { x: 1, y: 0 };
const W = { x: -1, y: 0 };

describe('słońce w równonoc', () => {
  it('w południe stoi na południu, na wysokości 90° minus szerokość geograficzna', () => {
    const poludnie = slonce.reduce((a, b) => (Math.abs(b.godzina) < Math.abs(a.godzina) ? b : a));
    expect(poludnie.dy).toBeLessThan(-0.99);
    expect((Math.atan(poludnie.tan) * 180) / Math.PI).toBeCloseTo(38, 0);
  });

  it('rano świeci od wschodu, po południu od zachodu', () => {
    expect(slonce[0]?.dx).toBeGreaterThan(0.8);
    expect(slonce.at(-1)?.dx).toBeLessThan(-0.8);
  });

  it('wolna elewacja: południe pełne okno, północ nic, wschód i zachód po równo', () => {
    expect(godzinySlonca(okno, 1.3, S, [], slonce)).toBeGreaterThan(9);
    expect(godzinySlonca(okno, 1.3, N, [], slonce)).toBe(0);
    const e = godzinySlonca(okno, 1.3, E, [], slonce);
    expect(e).toBeCloseTo(godzinySlonca(okno, 1.3, W, [], slonce), 6);
    expect(e).toBeGreaterThan(3.8);
    expect(e).toBeLessThan(5);
  });

  it('wysoki budynek od południa zabiera słońce, niski nie', () => {
    const wysoki = [przeszkoda([prostokat(-60, -20, 60, -8)], 30)];
    const niski = [przeszkoda([prostokat(-60, -20, 60, -8)], 1.2)];
    expect(godzinySlonca(okno, 1.3, S, wysoki, slonce)).toBeLessThan(1.5);
    expect(godzinySlonca(okno, 1.3, S, niski, slonce)).toBeGreaterThan(9);
  });

  it('próg cienia zgadza się z trygonometrią', () => {
    // Długi budynek na południu: w południe cień sięga H / tan(38°).
    const H = 10;
    const zasieg = H / Math.tan((38 * Math.PI) / 180);
    const w = (d: number) =>
      godzinySlonca({ x: 0, y: d }, 0, null, [przeszkoda([prostokat(-500, -1, 500, 0)], H)], slonce);
    expect(w(zasieg - 0.5)).toBe(0);
    expect(w(zasieg + 0.5)).toBeGreaterThan(9);
  });

  it('zbieżność południków: zero na 19°E, w Suwałkach kilka stopni', () => {
    expect(zbieznoscPuwg(19, 52)).toBe(0);
    expect((zbieznoscPuwg(23, 54) * 180) / Math.PI).toBeCloseTo(3.24, 1);
  });
});

describe('przesłanianie (§ 12)', () => {
  const sciana = (d: number, h: number) => [przeszkoda([prostokat(-100, d, 100, d + 10)], h)];
  it('przeszkoda bliżej niż jej wysokość ponad parapetem zasłania okno', () => {
    expect(przesloniete(okno, 1.3, N, sciana(10, 16), false)).toBe(true);
    expect(przesloniete(okno, 1.3, N, sciana(15, 16), false)).toBe(false);
  });
  it('powyżej 35 m wystarcza 35 m odległości, a w śródmieściu połowa', () => {
    expect(przesloniete(okno, 1.3, N, sciana(36, 80), false)).toBe(false);
    expect(przesloniete(okno, 1.3, N, sciana(8, 16), true)).toBe(false);
  });
  it('wąska przeszkoda zostawia wolny kąt 60° z boku', () => {
    expect(przesloniete(okno, 1.3, N, [przeszkoda([prostokat(-30, 6, -4, 12)], 20)], false)).toBe(false);
  });
});

it('punkty elewacji mają normalne na zewnątrz', () => {
  for (const p of punktyElewacji([prostokat(0, 0, 20, 12)])) {
    const srodek = { x: 10 - p.x, y: 6 - p.y };
    expect(srodek.x * p.normalna.x + srodek.y * p.normalna.y).toBeLessThan(0);
  }
});
