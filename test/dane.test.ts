import { describe, expect, it } from 'vitest';
import { atrybutyGeoserver, posList, tabelaHtml } from '../src/data/ogc.js';
import { czytajWkt, wzorIdentyfikatora } from '../src/data/uldk.js';
import { naPuwg, zPuwg92 } from '../src/geo/puwg.js';

describe('PUWG 1992', () => {
  it('zgadza się z punktem kontrolnym z ULDK (Warszawa, 21.0122 E, 52.2297 N)', () => {
    // Działka zwrócona dla tego punktu leży w zakresie E 637350–637962, N 486736–486994.
    const p = naPuwg(21.0122, 52.2297);
    expect(p.x).toBeGreaterThan(637350);
    expect(p.x).toBeLessThan(637962);
    expect(p.y).toBeGreaterThan(486736);
    expect(p.y).toBeLessThan(486994);
  });
  it('początek układu i przeliczenie w obie strony', () => {
    expect(naPuwg(19, 52).x).toBeCloseTo(500000, 6);
    for (const [l, b] of [
      [14.2, 53.9],
      [19, 52],
      [22.9, 49.1],
      [23.8, 54.2],
    ] as const) {
      const w = zPuwg92(naPuwg(l, b));
      expect(w.dlugosc).toBeCloseTo(l, 8);
      expect(w.szerokosc).toBeCloseTo(b, 8);
    }
  });
});

describe('formaty odpowiedzi', () => {
  it('WKT z ULDK', () => {
    expect(czytajWkt('SRID=2180;POLYGON((1 2,5 2,5 6,1 2))')).toEqual([
      [
        { x: 1, y: 2 },
        { x: 5, y: 2 },
        { x: 5, y: 6 },
      ],
    ]);
    expect(czytajWkt('MULTIPOLYGON(((0 0,1 0,1 1,0 0)),((9 9,10 9,10 10,9 9)))')).toHaveLength(2);
    expect(czytajWkt('POLYGON((0 0,9 0,9 9,0 0),(1 1,2 1,2 2,1 1))')).toHaveLength(1);
  });

  it('identyfikator działki', () => {
    for (const id of ['141201_1.0001.6509', '146510_8.0502.1/3', '026401_1.0031.AR_2.12/3'])
      expect(id).toMatch(wzorIdentyfikatora);
    for (const zly of ['Krzewina 134', '6509', '141201.0001.6509']) expect(zly).not.toMatch(wzorIdentyfikatora);
  });

  it('text/plain z GeoServera', () => {
    const t = `Results for FeatureType 'http://x:APP.POG.SO.PrawnieWiazacy':
--------------------------------------------
Oznaczenie = 43SO
Maksymalna wysokość zabudowy = null
geom = [GEOMETRY (Polygon) with 987 points]
--------------------------------------------`;
    expect(atrybutyGeoserver(t)).toEqual([
      { warstwa: 'APP.POG.SO.PrawnieWiazacy', pola: { Oznaczenie: '43SO', 'Maksymalna wysokość zabudowy': '' } },
    ]);
  });

  it('tabele HTML: pionowa i pozioma', () => {
    expect(tabelaHtml('<table><tr><td>Numer</td><td>5</td></tr><tr><td>Kontur</td><td>dr</td></tr></table>')).toEqual([
      { Numer: '5', Kontur: 'dr' },
    ]);
    expect(
      tabelaHtml(
        '<table><tr><th>Oznaczenie</th><th>Nazwa</th><th>WWW</th></tr><tr><td>MW.1</td><td>Stare &amp; Nowe</td><td><a href="http://bip.pl/1">plik</a></td></tr></table>',
      ),
    ).toEqual([{ Oznaczenie: 'MW.1', Nazwa: 'Stare & Nowe', WWW: 'plik http://bip.pl/1' }]);
  });

  it('gml:posList ma oś północną pierwszą', () => {
    expect(posList('480000 600000 480010 600000 480010 600020 480000 600000')).toEqual([
      { x: 600000, y: 480000 },
      { x: 600000, y: 480010 },
      { x: 600020, y: 480010 },
    ]);
  });
});
