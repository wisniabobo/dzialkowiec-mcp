import { describe, expect, it } from 'vitest';
import { policzChlonnosc, wystajePozaDzialke } from '../src/engine/chlonnosc.js';
import type { Ustalenia, Zabudowa, Zalozenia } from '../src/engine/typy.js';
import { dzialkaZObrysow } from '../src/geo/dzialka.js';
import { odlegloscObszarow, pole, prostokat, przeciecie } from '../src/geo/geometria.js';

/** `ile` działek szer × gl obok siebie, droga od południa. */
function licz(
  szer: number,
  gl: number,
  ile: number,
  zabudowa: Zabudowa,
  ustalenia: Ustalenia = {},
  zalozenia: Partial<Zalozenia> = {},
) {
  const obrysy = Array.from({ length: ile }, (_, i) =>
    prostokat(500_000 + i * szer, 300_000, 500_000 + (i + 1) * szer, 300_000 + gl),
  );
  const dzialka = dzialkaZObrysow(obrysy);
  for (const b of dzialka.boki) b.sasiedztwo = b.strona === 'południe' ? 'droga' : 'niezabudowana';
  const w = policzChlonnosc({
    dzialka,
    zabudowa,
    ustalenia,
    zalozenia,
    otoczenie: { budynki: [], drogi: [] },
    szerokosc: 52,
    dlugosc: 19,
  });
  const lokalne = obrysy.map((r) => r.map((p) => ({ x: p.x - dzialka.poczatek.x, y: p.y - dzialka.poczatek.y })));
  return { ...w, dzialka, lokalne };
}

describe('dom na kilku działkach', () => {
  it('jeden dom na dwóch działkach staje także na granicy między nimi', () => {
    const w = licz(20, 20, 2, 'jednorodzinna', {}, { ileDomow: 1 });
    const v = w.warianty[0];
    expect(v?.mieszkania).toBe(1);
    expect(v?.bryly).toHaveLength(1);
    expect(v?.kontrole.filter((k) => k.status === 'niespełnione')).toEqual([]);
    expect(wystajePozaDzialke(v as NonNullable<typeof v>, w.dzialka)).toBeLessThan(0.1);
  });

  it('dwie działki po 9 m, z których żadna nie mieści domu, razem mieszczą dom 140 m²', () => {
    const w = licz(9, 45, 2, 'jednorodzinna', {}, { ileDomow: 1, srednieMieszkanie: 140 });
    const v = w.warianty[0];
    const rzut = v?.bryly[0]?.rzut ?? [];
    expect(v?.powierzchnie.pum).toBeGreaterThan(120);
    expect(v?.powierzchnie.pum).toBeLessThan(160);
    const podDomem = w.lokalne.filter((r) => pole(przeciecie([rzut], [r])) > 1);
    expect(podDomem).toHaveLength(2);
  });

  it('10 działek po 1 arze: pojedynczo nic, razem kilka domów', () => {
    const w = licz(10, 10, 10, 'jednorodzinna');
    expect(w.warianty[0]?.mieszkania).toBeGreaterThanOrEqual(2);
    expect(w.uwagi[0]).toContain('m od granicy z drogą');
  });
});

describe('wąska działka pod dom', () => {
  it.each([12, 9])('szerokość %i m: ściany bez okien 1,5 m od boków, okna 4 m od tyłu', (szer) => {
    const w = licz(szer, 45, 1, 'jednorodzinna');
    const v = w.warianty[0];
    expect(v?.mieszkania).toBeGreaterThanOrEqual(1);
    expect(v?.kontrole.map((k) => k.nazwa)).toContain('Wąska działka');
    for (const b of w.dzialka.boki) {
      const ma = b.strona === 'północ' ? 4 : b.strona === 'południe' ? 2 : 1.5;
      const [a, k] = [b.punkty[0], b.punkty.at(-1)] as [(typeof b.punkty)[0], (typeof b.punkty)[0]];
      for (const q of v?.bryly ?? []) expect(odlegloscObszarow([q.rzut], [[a, k, k]])).toBeGreaterThan(ma - 0.05);
    }
  });

  it('blok nie korzysta z tej ulgi', () => {
    expect(licz(12, 45, 1, 'wielorodzinna').warianty).toHaveLength(0);
  });
});

describe('podział na działki pod domy', () => {
  it('minimalna działka 800 m² ogranicza liczbę domów na 5000 m²', () => {
    const w = licz(50, 100, 1, 'jednorodzinna', { minDzialka: 800, intensywnosc: 0.5, wysokosc: 9 });
    expect(w.warianty[0]?.mieszkania).toBeLessThanOrEqual(6);
    expect(w.warianty[0]?.ogranicza).toBe('minimalna działka na dom');
  });

  it('każdy dom ma podjazd na dwa auta', () => {
    for (const z of ['jednorodzinna', 'blizniacza', 'szeregowa'] as const) {
      const v = licz(50, 100, 1, z, { wysokosc: 9 }).warianty[0];
      expect(v?.stanowiska.naziemne, z).toBeGreaterThanOrEqual(2 * (v?.mieszkania ?? 0));
    }
  });
});
