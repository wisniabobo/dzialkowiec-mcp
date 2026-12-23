import type { Analiza } from '../analiza.js';
import { pietra } from '../engine/pietra.js';
import type { Wariant } from '../engine/typy.js';
import { doPuwg } from '../geo/dzialka.js';
import { type Obszar, type Pierscien, type Punkt, punktWewnetrzny } from '../geo/geometria.js';
import { zastrzezenie } from '../tools/tekst.js';

/**
 * DXF R12 (ASCII): najstarszy format, który bez pytań otwiera każdy CAD. Współrzędne w PUWG 1992,
 * metry. Budynki mają grubość równą wysokości, więc w widoku 3D od razu widać bryły.
 */
const WARSTWY: [string, number][] = [
  ['DZIALKA', 7],
  ['GRANICA_ZABUDOWY', 1],
  ['BUDYNKI', 5],
  ['KONDYGNACJE', 8],
  ['SASIEDZI', 9],
  ['DROGI', 252],
  ['JEZDNIE', 253],
  ['MIEJSCA_POSTOJOWE', 30],
  ['DOJSCIA', 254],
  ['GARAZ_PODZIEMNY', 6],
  ['PLAC_ZABAW', 40],
  ['ODPADY', 33],
  ['DRZEWA', 3],
  ['OPISY', 7],
];

const CP1250: Record<string, number> = {
  Ą: 0xa5,
  Ć: 0xc6,
  Ę: 0xca,
  Ł: 0xa3,
  Ń: 0xd1,
  Ó: 0xd3,
  Ś: 0x8c,
  Ź: 0x8f,
  Ż: 0xaf,
  ą: 0xb9,
  ć: 0xe6,
  ę: 0xea,
  ł: 0xb3,
  ń: 0xf1,
  ó: 0xf3,
  ś: 0x9c,
  ź: 0x9f,
  ż: 0xbf,
  '²': 0xb2,
  '°': 0xb0,
  '±': 0xb1,
};
const naCp1250 = (s: string) =>
  Buffer.from([...s].map((c) => CP1250[c] ?? (c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63)));

export function dxf(a: Analiza, w: Wariant | undefined, podpis = zastrzezenie()): Buffer {
  const d = a.wynik.dzialka;
  const o: string[] = [];
  const g = (kod: number, v: string | number) => o.push(String(kod), String(v));
  const n = (v: number) => v.toFixed(3);
  const P = (p: Punkt) => doPuwg(d, p);
  const polilinia = (r: Punkt[], warstwa: string, opc: { zamknieta?: boolean; z?: number; grubosc?: number } = {}) => {
    const { zamknieta = true, z = 0, grubosc = 0 } = opc;
    g(0, 'POLYLINE');
    g(8, warstwa);
    g(66, 1);
    g(70, zamknieta ? 1 : 0);
    g(10, 0);
    g(20, 0);
    g(30, n(z));
    if (grubosc) g(39, n(grubosc));
    for (const q of r) {
      const p = P(q);
      g(0, 'VERTEX');
      g(8, warstwa);
      g(10, n(p.x));
      g(20, n(p.y));
      g(30, n(z));
    }
    g(0, 'SEQEND');
    g(8, warstwa);
  };
  const obszar = (x: Obszar | undefined, warstwa: string, opc = {}) => {
    for (const r of x ?? []) polilinia(r, warstwa, opc);
  };
  const tekst = (q: Punkt, t: string, h: number, warstwa = 'OPISY') => {
    const p = P(q);
    g(0, 'TEXT');
    g(8, warstwa);
    g(10, n(p.x));
    g(20, n(p.y));
    g(30, 0);
    g(40, n(h));
    g(1, t);
  };

  const b = d.obrys.flat().map(P);
  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$ACADVER');
  g(1, 'AC1009');
  g(9, '$DWGCODEPAGE');
  g(3, 'ANSI_1250');
  g(9, '$INSUNITS');
  g(70, 6);
  g(9, '$EXTMIN');
  g(10, n(Math.min(...b.map((p) => p.x)) - 20));
  g(20, n(Math.min(...b.map((p) => p.y)) - 20));
  g(30, 0);
  g(9, '$EXTMAX');
  g(10, n(Math.max(...b.map((p) => p.x)) + 20));
  g(20, n(Math.max(...b.map((p) => p.y)) + 20));
  g(30, 0);
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'TABLES');
  g(0, 'TABLE');
  g(2, 'LTYPE');
  g(70, 1);
  g(0, 'LTYPE');
  g(2, 'CONTINUOUS');
  g(70, 0);
  g(3, 'Solid line');
  g(72, 65);
  g(73, 0);
  g(40, 0);
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, WARSTWY.length);
  for (const [nazwa, kolor] of WARSTWY) {
    g(0, 'LAYER');
    g(2, nazwa);
    g(70, 0);
    g(62, kolor);
    g(6, 'CONTINUOUS');
  }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'ENTITIES');

  obszar(d.obrys, 'DZIALKA');
  obszar(a.wynik.obszarZabudowy, 'GRANICA_ZABUDOWY');
  for (const s of a.teren.osm?.budynki ?? []) obszar(s.rzut, 'SASIEDZI', { grubosc: s.wysokosc });
  for (const r of a.teren.osm?.drogi ?? []) polilinia(r.linia, 'DROGI', { zamknieta: false });
  for (const q of w?.bryly ?? []) {
    polilinia(q.rzut, 'BUDYNKI', { grubosc: q.wysokosc });
    for (const p of pietra(q)) polilinia(p.rzut, 'KONDYGNACJE', { z: p.z1 });
    tekst(punktWewnetrzny([q.rzut]), `${q.kondygnacje} kond., ${q.wysokosc.toFixed(1).replace('.', ',')} m`, 1.4);
  }
  const t = w?.teren;
  if (t) {
    for (const p of t.parkingi) {
      obszar(p.stanowiska, 'MIEJSCA_POSTOJOWE');
      polilinia(p.manewrowa, 'JEZDNIE');
    }
    obszar(t.dojazdy, 'JEZDNIE');
    for (const q of w.bryly) if (q.plac) polilinia(q.plac, 'JEZDNIE');
    obszar(t.dojscia, 'DOJSCIA');
    if (t.garaz) {
      obszar(t.garaz.obrys, 'GARAZ_PODZIEMNY', { z: -3.1 * t.garaz.poziomy, grubosc: 3.1 * t.garaz.poziomy });
      if (t.garaz.wjazd) polilinia(t.garaz.wjazd, 'JEZDNIE');
    }
    if (t.placZabaw) polilinia(t.placZabaw, 'PLAC_ZABAW');
    if (t.odpady) polilinia(t.odpady, 'ODPADY');
    for (const p of t.drzewa) {
      const q = P(p);
      g(0, 'CIRCLE');
      g(8, 'DRZEWA');
      g(10, n(q.x));
      g(20, n(q.y));
      g(30, 0);
      g(40, '2.0');
    }
  }
  for (const k of d.boki)
    if (k.dlugosc > 5) tekst(srodek(k.punkty), `${k.id} ${k.dlugosc.toFixed(1).replace('.', ',')} m`, 1.1);
  const dol = Math.min(...d.obrys.flat().map((p) => p.y));
  const lewo = Math.min(...d.obrys.flat().map((p) => p.x));
  tekst(
    { x: lewo, y: dol - 6 },
    `${a.teren.nazwa}   ${w ? `${w.nazwa}, PUM ${Math.round(w.powierzchnie.pum)} m²` : ''}`,
    1.6,
  );
  tekst({ x: lewo, y: dol - 9 }, podpis, 1.1);
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return naCp1250(`${o.join('\r\n')}\r\n`);
}

const srodek = (l: Pierscien): Punkt => {
  const a = l[0] as Punkt;
  const b = l.at(-1) as Punkt;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
};
