import { describe, expect, it } from 'vitest';
import { czytajDxf, zapiszDxf } from '../src/cad/dxf.js';
import { dxfKoncepcji, rysunekGeodezyjny } from '../src/cad/geodezja.js';
import type { RysunekCad } from '../src/cad/rysunek.js';
import { epsg2000, rozpoznajUklad, strefa2000, z92Na2000, z2000Na92 } from '../src/geo/puwg.js';
import type { Scena } from '../src/render/scena.js';

/** Ten sam narożnik działki z ULDK (GUGiK) w PUWG 1992 i we wszystkich strefach PL-2000. */
const WZORCE_GUGIK = [
  {
    p92: { x: 566506.135076308, y: 238877.679369436 },
    p2000: {
      5: [5853153.09355012, 5553568.52725456],
      6: [6638213.79541725, 5543700.18736607],
      7: [7423208.45, 5542467.82],
    },
  },
  {
    p92: { x: 677047.398922, y: 481558.911983 },
    p2000: {
      6: [6745542.66303748, 5788079.12784879],
      7: [7540353.05000082, 5782163.95999707],
      8: [8335136.04970871, 5784739.38432157],
    },
  },
  {
    p92: { x: 755314.999686013, y: 675326.381265264 },
    p2000: { 7: [7624007.34052666, 5973697.82664961], 8: [8426735.94, 5972624.47] },
  },
] as const;

describe('układ PL-2000', () => {
  it('zgadza się z GUGiK co do centymetra', () => {
    for (const { p92, p2000 } of WZORCE_GUGIK)
      for (const [strefa, [x, y]] of Object.entries(p2000)) {
        const p = z92Na2000(p92, Number(strefa));
        expect(Math.hypot(p.x - x, p.y - y), `strefa ${strefa}`).toBeLessThan(0.01);
        const w = z2000Na92(p);
        expect(Math.hypot(w.x - p92.x, w.y - p92.y)).toBeLessThan(0.001);
      }
  });

  it('dobiera strefę do położenia', () => {
    expect([14.5, 18.6, 21, 23.1].map(strefa2000)).toEqual([5, 6, 7, 8]);
    expect(epsg2000(7)).toBe('EPSG:2178');
  });

  it('rozpoznaje układ cudzego rysunku, także z zamienionymi osiami', () => {
    const [w] = WZORCE_GUGIK;
    const [x, y] = w.p2000[7];
    for (const p of [
      { x, y },
      { x: y, y: x },
    ]) {
      const u = rozpoznajUklad(p);
      expect(u?.nazwa).toBe('EPSG:2178');
      const q = u?.na92(p) ?? { x: 0, y: 0 };
      expect(Math.hypot(q.x - w.p92.x, q.y - w.p92.y)).toBeLessThan(0.01);
    }
    expect(rozpoznajUklad(w.p92)?.nazwa).toBe('EPSG:2180');
    expect(rozpoznajUklad({ x: 12, y: 40 })).toBeNull();
  });
});

const RYSUNEK: RysunekCad = {
  tytul: 'próba',
  uklad: 'lokalny',
  warstwy: [
    { nazwa: 'BUDYNKI', kolor: 5 },
    { nazwa: 'OPISY', kolor: 7 },
  ],
  elementy: [
    {
      t: 'linia',
      w: 'BUDYNKI',
      p: [
        [0, 0],
        [20, 0],
        [20, 12.5],
        [0, 12.5],
      ],
      zamknieta: true,
      h: 13,
    },
    { t: 'kolo', w: 'BUDYNKI', p: [5, 5], r: 2 },
    { t: 'tekst', w: 'OPISY', p: [1, 1], s: 'Zażółć gęślą jaźń, 24 m², 45° ±2 „ŻÓŁĆ”', h: 1.2 },
  ],
};

describe('DXF', () => {
  it('zapisany i odczytany rysunek jest taki sam, z polskimi znakami', () => {
    const r = czytajDxf(zapiszDxf(RYSUNEK));
    expect(r.warstwy.map((w) => [w.nazwa, w.kolor])).toEqual([
      ['BUDYNKI', 5],
      ['OPISY', 7],
    ]);
    const [linia, kolo, tekst] = r.elementy;
    expect(linia).toMatchObject({
      t: 'linia',
      zamknieta: true,
      h: 13,
      p: [
        [0, 0],
        [20, 0],
        [20, 12.5],
        [0, 12.5],
      ],
    });
    expect(kolo).toMatchObject({ t: 'kolo', p: [5, 5], r: 2 });
    expect(tekst).toMatchObject({ t: 'tekst', s: 'Zażółć gęślą jaźń, 24 m2, 45° ±2 „ŻÓŁĆ”' });
  });

  it('czyta nowsze pliki: LWPOLYLINE z łukiem, blok obrócony o 90° i milimetry', () => {
    const dxf = [
      '0,SECTION,2,HEADER,9,$ACADVER,1,AC1027,9,$INSUNITS,70,4,0,ENDSEC',
      '0,SECTION,2,TABLES,0,TABLE,2,LAYER,0,LAYER,2,A-WALL,62,1,0,ENDTAB,0,ENDSEC',
      '0,SECTION,2,BLOCKS,0,BLOCK,2,SLUP,10,0,20,0,0,LINE,8,0,10,0,20,0,11,1000,21,0,0,ENDBLK,0,ENDSEC',
      '0,SECTION,2,ENTITIES,0,LWPOLYLINE,8,A-WALL,90,2,70,1,10,0,20,0,42,1,10,10000,20,0,42,1',
      '0,INSERT,8,A-WALL,2,SLUP,10,5000,20,5000,50,90',
      '0,MTEXT,8,A-WALL,10,0,20,0,40,250,1,{\\fArial|b0;Pokój\\Pdzienny}',
      '0,ENDSEC,0,EOF',
    ]
      .join(',')
      .split(',')
      .join('\n');
    const r = czytajDxf(dxf);
    const [okrag, slup, tekst] = r.elementy;
    // Dwa półkola o promieniu 5 m: z łuków powstaje okrąg, a jednostki są już w metrach.
    if (okrag?.t !== 'linia' || slup?.t !== 'linia' || tekst?.t !== 'tekst') throw new Error('zły typ');
    for (const [x, y] of okrag.p) expect(Math.hypot(x - 5, y)).toBeCloseTo(5, 6);
    expect(slup.p[1]?.[0]).toBeCloseTo(5, 6);
    expect(slup.p[1]?.[1]).toBeCloseTo(6, 6);
    expect(slup.w).toBe('A-WALL');
    expect(tekst.s).toBe('Pokój dzienny');
  });

  it('po polsku mówi, co jest nie tak z plikiem', () => {
    expect(() => czytajDxf('AC1032 cokolwiek')).toThrow('DWG');
    expect(() => czytajDxf('AutoCAD Binary DXF')).toThrow('ASCII');
    expect(() => czytajDxf('to nie jest rysunek')).toThrow('nie jest plik DXF');
  });
});

describe('koncepcja w CAD', () => {
  const scena = {
    analiza: 'abc123',
    tytul: '126104_9.0045.1/111',
    zastrzezenie: 'Sprawdź dane',
    dlugosc: 19.92,
    poczatek: [566500, 238870],
    obrys: [
      [
        [0, 0],
        [40, 0],
        [40, 30],
        [0, 30],
      ],
    ],
    obszar: [],
    boki: [{ id: 'A', m: 40, p: [20, 0], n: [0, -1], droga: true }],
    sasiedzi: [],
    drogi: [],
    warianty: [
      {
        id: 'W1',
        nazwa: 'Garaż podziemny',
        skrot: 'PUM',
        uzytkowa: 900,
        bryly: [
          {
            r: [
              [10, 8],
              [30, 8],
              [30, 22],
              [10, 22],
            ],
            n: 4,
            h: 13,
            c: 0.45,
            k: 3,
          },
        ],
        stanowiska: [],
        jezdnie: [],
        chodniki: [],
        drzewa: [[5, 5]],
        miejsca: { poziomy: 1 },
      },
    ],
  } as unknown as Scena;

  it('leży w PL-2000 i zachowuje wymiary budynku co do milimetra', () => {
    const r = rysunekGeodezyjny(scena);
    expect(r.uklad).toBe('EPSG:2178');
    const bud = r.elementy.find((e) => e.t === 'linia' && e.w === 'BUDYNKI');
    if (bud?.t !== 'linia') throw new Error('brak budynku');
    const [a, b, c] = bud.p as [[number, number], [number, number], [number, number]];
    // Skala odwzorowań różni się o ok. 0,06%, więc 20 m może mieć najwyżej 2 cm różnicy.
    expect(Math.hypot(b[0] - a[0], b[1] - a[1])).toBeCloseTo(20, 1);
    expect(Math.hypot(c[0] - b[0], c[1] - b[1])).toBeCloseTo(14, 1);
    expect(a[0]).toBeGreaterThan(7_400_000);
  });

  it('DXF ma warstwy, wymiary i opis układu', () => {
    const r = czytajDxf(dxfKoncepcji(scena));
    const warstwy = r.warstwy.map((w) => w.nazwa);
    for (const w of ['DZIALKA', 'BUDYNKI', 'KONDYGNACJE', 'WYMIARY', 'OPISY']) expect(warstwy).toContain(w);
    const teksty = r.elementy.flatMap((e) => (e.t === 'tekst' ? [e.s] : []));
    expect(teksty.join(' | ')).toContain('PL-2000, strefa 7 (EPSG:2178)');
    expect(teksty).toContain('4 kond., 13,0 m');
    // Budynek stoi 8 m od dolnej i od górnej granicy oraz 10 m od bocznych.
    expect(teksty.filter((t) => t === '8,00')).toHaveLength(2);
    expect(teksty.filter((t) => t === '10,00')).toHaveLength(2);
  });
});
