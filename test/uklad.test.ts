import { describe, expect, it } from 'vitest';
import { policzChlonnosc, type ZapytanieChlonnosci } from '../src/engine/chlonnosc.js';
import { obszarZabudowy } from '../src/engine/obszar.js';
import { paski, rzuty, skroc, ukladyObrzezne } from '../src/engine/uklad.js';
import { type Dzialka, dzialkaZObrysow } from '../src/geo/dzialka.js';
import {
  type Obszar,
  odleglosc,
  odlegloscObszarow,
  type Pierscien,
  type Punkt,
  pole,
  prostokat,
  roznica,
} from '../src/geo/geometria.js';

const sciany = (r: Pierscien) => r.map((p, i) => odleglosc(p, r[(i + 1) % r.length] as Punkt));
const poza = (r: Obszar, o: Obszar) => pole(roznica(r, o));

/** Działka, która skręca razem z ulicą o ok. 25°, jak wiele miejskich działek pod bloki. */
const ZAKRET: Pierscien = [
  { x: 0, y: 0 },
  { x: 28, y: 10 },
  { x: 8, y: 58 },
  { x: 8, y: 120 },
  { x: -20, y: 120 },
  { x: -20, y: 52 },
];

function dzialka(r: Pierscien, droga: string[] = ['A']): Dzialka {
  const d = dzialkaZObrysow([r.map((p) => ({ x: p.x + 500_000, y: p.y + 500_000 }))]);
  for (const b of d.boki) b.sasiedztwo = droga.includes(b.id) ? 'droga' : 'niezabudowana';
  return d;
}

const zapytanie = (d: Dzialka, u: ZapytanieChlonnosci['ustalenia']): ZapytanieChlonnosci => ({
  dzialka: d,
  zabudowa: 'wielorodzinna',
  ustalenia: { zielen: 0.2, miejscNaMieszkanie: 1, ...u },
  otoczenie: { budynki: [], drogi: [] },
  szerokosc: 52,
  dlugosc: 19,
});

describe('budynki załamane wzdłuż granicy', () => {
  const d = dzialka(ZAKRET);
  const obszar = obszarZabudowy(d, { kondygnacje: 4, wielorodzinny: true }, { budynki: [], drogi: [] });
  const uklady = ukladyObrzezne(obszar, 13.5, 14);

  it('idą za zakrętem ulicy i mają czyste narożniki', () => {
    expect(uklady.length).toBeGreaterThan(0);
    for (const u of uklady) {
      const r = rzuty(u);
      expect(r).toHaveLength(1);
      expect(Math.min(...sciany(r[0]?.[0] as Pierscien))).toBeGreaterThanOrEqual(6);
      expect(poza(r[0] as Obszar, obszar)).toBeLessThan(0.3);
    }
  });

  it('po skróceniu, także do jednego skrzydła, nadal mieszczą się w obszarze zabudowy', () => {
    for (const u of uklady)
      for (const f of [0.9, 0.7, 0.5, 0.35])
        for (const r of rzuty(skroc(u, f, 14))) expect(poza(r, obszar)).toBeLessThan(0.3);
  });

  it('wykorzystują zakręconą działkę lepiej niż prosty budynek', () => {
    const w = policzChlonnosc(zapytanie(d, { intensywnosc: 2.4, zabudowa: 0.4, wysokosc: 16 }));
    const glowny = w.warianty[0];
    expect(glowny?.bryly[0]?.rzut.length).toBeGreaterThan(4);
    for (const v of w.warianty)
      expect(v.kontrole.find((k) => k.nazwa === 'Odległość od granic')?.status).toBe('spełnione');
  });
});

it('budynki w jednym rzędzie zachowują odstęp, choć działka dzieli rząd na kawałki', () => {
  // Klin wcięty w działkę od góry: dwa kawałki rzędu dzieli mniej niż 8 m.
  const obszar: Obszar = [
    [
      { x: 0, y: 0 },
      { x: 90, y: 0 },
      { x: 90, y: 20 },
      { x: 47, y: 20 },
      { x: 45, y: 6 },
      { x: 43, y: 20 },
      { x: 0, y: 20 },
    ],
  ];
  const s = paski(obszar, {
    kat: 0,
    glebokosc: 12,
    odstep: 14,
    odstepSzczytow: 8,
    minDlugosc: 14,
    maxDlugosc: 66,
    przesuniecie: 0.01,
    kotwica: 0,
  });
  expect(s.length).toBe(2);
  const [a, b] = rzuty(s) as [Obszar, Obszar];
  expect(odlegloscObszarow(a, b)).toBeGreaterThanOrEqual(7.99);
});

describe('ściany bez okien', () => {
  const d = dzialka(prostokat(0, 0, 20, 60));

  it('w wariancie w granicy szczyty są ślepe, a dłuższe ściany nie', () => {
    const w = policzChlonnosc(
      zapytanie(d, { intensywnosc: 2, zabudowa: 0.6, wysokosc: 13, wGranicy: ['B', 'D'], liniaZabudowy: 0 }),
    ).warianty[0];
    expect(w?.bryly.length).toBeGreaterThan(0);
    for (const b of w?.bryly ?? []) {
      const s = sciany(b.rzut);
      for (const i of b.slepe ?? []) {
        expect(b.szczyty).toContain(i);
        expect(s[i]).toBeCloseTo(b.glebokosc, 1);
      }
    }
    expect(w?.bryly.some((b) => b.slepe?.length)).toBe(true);
    expect(w?.kontrole.find((k) => k.nazwa === 'Odległość od granic')?.status).toBe('spełnione');
  });
});

describe('gdy nic się nie mieści', () => {
  it('mówi, ile miejsca zostaje i ile potrzeba, i podpowiada inną zabudowę', () => {
    const u = policzChlonnosc(zapytanie(dzialka(prostokat(0, 0, 15, 45)), { wysokosc: 9, zabudowa: 0.4 })).uwagi.join(
      ' ',
    );
    expect(u).toMatch(/zostaje pas szeroki najwyżej na [\d,]+ m, a blok potrzebuje co najmniej 10 m/);
    expect(u).toContain('zmieści się: ');
    expect(u).toContain('dom wolnostojący');
  });

  it('na wąskiej działce proponuje płytszy blok zamiast odpowiedzi „nie da się”', () => {
    const w = policzChlonnosc(
      zapytanie(dzialka(prostokat(0, 0, 18.5, 56)), { intensywnosc: 1.2, zabudowa: 0.4, wysokosc: 13 }),
    );
    expect(w.warianty[0]?.bryly[0]?.glebokosc).toBe(10);
  });
});
