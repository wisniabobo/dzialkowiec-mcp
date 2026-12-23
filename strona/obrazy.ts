/**
 * Obrazki do README: prawdziwy budynek obok wyniku i obracający się model.
 *
 *   node scripts/ts.mjs strona/obrazy.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { type Blok, policzBlok, type TerenBloku } from '../nauka/bloki.js';
import type { Wariant } from '../src/engine/typy.js';
import { ramka } from '../src/geo/geometria.js';
import { aksonometria } from '../src/render/aksonometria.js';
import { svgNaPng } from '../src/render/png.js';
import { rysujRzut } from '../src/render/rzut.js';
import type { Scena } from '../src/render/scena.js';
import { apng, type Klatka } from './apng.js';

const DZIALKA = '126102_9.0042.796';
mkdirSync('docs/obrazy', { recursive: true });
const rozmiar = (svg: string) =>
  (svg.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? []).slice(1).map(Number) as [number, number];
const wstaw = (svg: string, x: number, y: number, w: number) => {
  const [W, H] = rozmiar(svg);
  return svg.replace(
    /<svg [^>]*>/,
    `<svg x="${x}" y="${y}" width="${w}" height="${(w * H) / W}" viewBox="0 0 ${W} ${H}">`,
  );
};
const pl = (v: number) => v.toLocaleString('pl-PL', { maximumFractionDigits: 0, useGrouping: 'always' });

const p = (JSON.parse(readFileSync('nauka/przyklad.json', 'utf8')) as { blok: Blok; teren: TerenBloku }[]).find(
  (x) => x.blok.dzialka === DZIALKA,
);
const w = p && policzBlok(p.blok, p.teren);
if (!p || !w || 'odpada' in w) throw new Error('brak danych przykładu');
const wariant = w.wynik.warianty[0] as Wariant;
const b = ramka(w.dzialka.obrys.flat());
const okno = { minX: b.minX - 5, maxX: b.maxX + 5, minY: b.minY - 5, maxY: b.maxY + 5 };
const o = { okno, szerokosc: 420, legenda: false, podpisy: false };
const stoi = rysujRzut(w.dzialka, {
  ...o,
  wariant: {
    ...wariant,
    bryly: w.stoi.map((rzut) => ({
      rzut,
      kondygnacje: p.blok.n,
      wysokosc: 1 + 3 * p.blok.n,
      glebokosc: 12,
      cokol: 0,
      wysokoscKondygnacji: 3,
    })),
    teren: { parkingi: [], dojazdy: [], dojscia: [], drzewa: [] },
  },
});
const policzone = rysujRzut(w.dzialka, { ...o, wariant, obszarZabudowy: w.wynik.obszarZabudowy });
const [W0, H0] = rozmiar(stoi);
const wys = 840;
const szer = (wys * W0) / H0;
const napis = (x: number, y: number, t: string, r: number, waga = 400, kolor = '#15191c') =>
  `<text x="${x}" y="${y}" font-family="Barlow" font-size="${r}" font-weight="${waga}" fill="${kolor}">${t}</text>`;
const lewy = 90;
const prawy = 730;
const obraz = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 1040"><rect width="1280" height="1040" fill="#fff"/><rect x="12" y="12" width="1256" height="1016" fill="none" stroke="#15191c" stroke-width="2.5"/><path d="M640 12V1028" stroke="#15191c" stroke-width="1.2"/>${napis(lewy - 30, 74, 'Stoi', 40, 600)}${napis(lewy - 30, 112, `${pl(p.blok.pum)} m² PUM, z rejestrów`, 27, 400, '#56616a')}${napis(prawy - 30, 74, 'Policzone', 40, 600)}${napis(prawy - 30, 112, `${pl(wariant.powierzchnie.pum)} m² PUM, bez podglądania`, 27, 400, '#56616a')}${wstaw(stoi, lewy + 40, 150, szer)}${wstaw(policzone, prawy + 40, 150, szer)}</svg>`;
writeFileSync('docs/obrazy/porownanie.png', await svgNaPng(obraz, 1280));

// Obrót: ta sama skala i ten sam środek w każdej klatce, więc budynek kręci się w miejscu.
const s = JSON.parse(readFileSync('strona/przyklady/krakow-zakret.json', 'utf8')) as Scena;
const sama: Scena = { ...s, sasiedzi: [], drogi: [] };
const [KW, KH] = [760, 470];
// Margines mieści cały cień, żeby krawędź rysunku go nie ucinała.
const [skala, margines, pochylenie] = [5.6, 45, 33];
const obrys = s.obrys.flat();
const sr = [0, 1].map((i) => {
  const v = obrys.map((q) => q[i as 0 | 1]);
  return (Math.min(...v) + Math.max(...v)) / 2;
}) as [number, number];
const h = Math.max(...(s.warianty[0]?.bryly ?? []).map((x) => x.h));
const [sF, cF] = [Math.sin((pochylenie * Math.PI) / 180), Math.cos((pochylenie * Math.PI) / 180)];
const ILE = 60;
const klatki: Klatka[] = [];
for (let i = 0; i < ILE; i++) {
  const azymut = 285 + (i * 360) / ILE;
  const A = (azymut * Math.PI) / 180;
  const u = ([x, y]: readonly number[]) => (x as number) * Math.cos(A) + (y as number) * Math.sin(A);
  const v = ([x, y]: readonly number[]) => -(x as number) * Math.sin(A) + (y as number) * Math.cos(A);
  const [u0, u1] = [Math.min(...obrys.map(u)) - margines, Math.max(...obrys.map(u)) + margines];
  const gora = (Math.max(...obrys.map(v)) + margines) * sF + h * cF * 0.9;
  const svg = aksonometria(sama, 0, { azymut, pochylenie, margines, szerokosc: Math.round((u1 - u0) * skala) });
  const x = KW / 2 - (u(sr) - u0) * skala;
  const y = KH * 0.6 - (gora - v(sr) * sF) * skala;
  const klatka = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${KW} ${KH}"><rect width="${KW}" height="${KH}" fill="#fff"/>${wstaw(svg, x, y, (u1 - u0) * skala)}</svg>`;
  const png = PNG.sync.read(await svgNaPng(klatka, KW));
  klatki.push({ width: png.width, height: png.height, data: png.data });
}
const anim = apng(klatki, 110);
writeFileSync('docs/obrazy/obrot.png', anim);
console.log(`docs/obrazy: porownanie.png, obrot.png (${Math.round(anim.length / 1024)} KB, ${ILE} klatek)`);
