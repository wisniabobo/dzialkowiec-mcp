import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { naBdot } from '../src/data/bdot.js';
import { sprawdzZagrozenia } from '../src/data/zagrozenia.js';
import { type Dzialka, dzialkaZObrysow } from '../src/geo/dzialka.js';

/** Mapa udawana w pamięci: `rysuj` mówi, które metry (PUWG 1992) są zamalowane na danej warstwie. */
let rysuj: (warstwy: string, x: number, y: number) => boolean = () => false;
let awaria = false;
const prawdziwy = globalThis.fetch;
beforeEach(() => {
  globalThis.fetch = async (wejscie) => {
    const u = new URL(String(wejscie));
    if (awaria || !u.href.includes('BDOT10k')) throw new Error('brak sieci');
    const [x0, y0, x1, y1] = (u.searchParams.get('BBOX') ?? '').split(',').map(Number) as [
      number,
      number,
      number,
      number,
    ];
    const [w, h] = [Number(u.searchParams.get('WIDTH')), Number(u.searchParams.get('HEIGHT'))];
    const png = new PNG({ width: w, height: h });
    for (let i = 0; i < w * h; i++) {
      const x = x0 + (((i % w) + 0.5) / w) * (x1 - x0);
      const y = y1 - ((Math.floor(i / w) + 0.5) / h) * (y1 - y0);
      if (rysuj(u.searchParams.get('LAYERS') ?? '', x, y)) png.data.set([60, 130, 220, 255], i * 4);
    }
    return new Response(new Uint8Array(PNG.sync.write(png)), { headers: { 'content-type': 'image/png' } });
  };
});
afterEach(() => {
  globalThis.fetch = prawdziwy;
  awaria = false;
});

let przesuniecie = 0;
/** Kwadrat 100 × 100 m; za każdym razem w innym miejscu, żeby nie trafić na zapamiętaną odpowiedź. */
function kwadrat(): { d: Dzialka; x: number; y: number } {
  przesuniecie += 5000;
  const [x, y] = [400_000 + przesuniecie, 300_000];
  const p = (a: number, b: number) => ({ x: x + a, y: y + b });
  return { d: dzialkaZObrysow([[p(0, 0), p(100, 0), p(100, 100), p(0, 100)]]), x, y };
}
const sprawdz = async (d: Dzialka, co: 'woda' | 'energetyka' | 'cmentarz' | 'halas' | 'las') =>
  (
    await sprawdzZagrozenia(
      { dzialka: d, ewidencja: null, osm: null, planowanie: Promise.resolve({ mpzp: null, ouz: false }), miasto: true },
      [co],
    )
  )[0];

describe('urzędowa mapa topograficzna', () => {
  it('mierzy odległość od granicy i udział w działce', async () => {
    const { d, x } = kwadrat();
    rysuj = (_, px) => px > x + 130 && px < x + 134;
    const linia = await naBdot(d, 'energetyka');
    expect(linia.odleglosc).toBeGreaterThan(29);
    expect(linia.odleglosc).toBeLessThan(31.5);
    expect(linia.udzial).toBe(0);
    const { d: d2, x: x2 } = kwadrat();
    rysuj = (_, px) => px < x2 + 40;
    const staw = await naBdot(d2, 'woda');
    expect(staw.odleglosc).toBe(0);
    expect(staw.udzial).toBeCloseTo(0.4, 1);
  });

  it('staw na dużej części działki zatrzymuje budowę, a linia nad działką także', async () => {
    const { d, x } = kwadrat();
    rysuj = (w, px) => (w.includes('WPow') && px < x + 60) || (w === 'LEle' && Math.abs(px - x - 50) < 2);
    expect(await sprawdz(d, 'woda')).toMatchObject({ poziom: 'stop', fakt: expect.stringContaining('60%') });
    expect(await sprawdz(d, 'energetyka')).toMatchObject({
      poziom: 'stop',
      fakt: expect.stringContaining('nad działką'),
    });
  });

  it('gdy OpenStreetMap milczy, cmentarz, kolej i las bierze z mapy urzędowej', async () => {
    const { d, x } = kwadrat();
    rysuj = (w, px) =>
      (w === 'TerCm' && px > x + 130) ||
      (w.includes('LKZelD') && px > x + 112 && px < x + 116) ||
      (w === 'TLes' && px < x - 5);
    expect(await sprawdz(d, 'cmentarz')).toMatchObject({
      poziom: 'stop',
      fakt: expect.stringMatching(/cmentarz \d+ m od działki/),
    });
    expect(await sprawdz(d, 'halas')).toMatchObject({ poziom: 'stop', zrodlo: expect.stringContaining('BDOT10k') });
    expect(await sprawdz(d, 'las')).toMatchObject({ poziom: 'uwaga' });
  });

  it('pusta mapa znaczy „czysto”, a niedostępna „brak danych”', async () => {
    rysuj = () => false;
    for (const co of ['woda', 'energetyka', 'cmentarz', 'halas', 'las'] as const)
      expect((await sprawdz(kwadrat().d, co))?.poziom, co).toBe('ok');
    awaria = true;
    for (const co of ['woda', 'energetyka', 'cmentarz', 'halas', 'las'] as const)
      expect((await sprawdz(kwadrat().d, co))?.poziom, co).toBe('brak danych');
  });
});
