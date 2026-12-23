import type { Dzialka } from '../geo/dzialka.js';
import { naLewo, odlegloscObszarow, odsun, pole, przeciecie, ramkaObszaru } from '../geo/geometria.js';
import { obrysyZKonturow, wygladz } from '../geo/wektoryzacja.js';
import { GODZINA } from './http.js';
import { mapa } from './ogc.js';
import type { OtoczenieOsm } from './osm.js';

const BAZA = 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaEwidencjiGruntow';
const ZASIEG = 60;

/**
 * Zapasowe źródło budynków: krajowa mapa ewidencyjna. Usługa publikuje tylko obraz konturów,
 * więc obrysy odtwarzamy z pikseli. Wysokości nie ma, dlatego zawsze jest szacunkiem.
 */
export async function budynkiZEwidencji(d: Dzialka): Promise<OtoczenieOsm> {
  const b = ramkaObszaru(d.obrys);
  const szer = b.maxX - b.minX + 2 * ZASIEG;
  const wys = b.maxY - b.minY + 2 * ZASIEG;
  const px = Math.max(0.25, Math.max(szer, wys) / 1600);
  const w = Math.round(szer / px);
  const h = Math.round(wys / px);
  const png = await mapa(
    BAZA,
    'budynki',
    {
      minX: b.minX - ZASIEG + d.poczatek.x,
      minY: b.minY - ZASIEG + d.poczatek.y,
      maxX: b.maxX + ZASIEG + d.poczatek.x,
      maxY: b.maxY + ZASIEG + d.poczatek.y,
    },
    w,
    h,
    { zrodlo: 'Ewidencja budynków (GUGiK)', waznosc: 24 * GODZINA },
  );
  const linia = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++)
    if (
      (png.data[i * 4 + 3] as number) > 90 &&
      (png.data[i * 4] as number) > 120 &&
      (png.data[i * 4 + 1] as number) < 90
    )
      linia[i] = 1;

  const wynik: OtoczenieOsm = {
    budynki: [],
    naDzialce: [],
    drogi: [],
    linie: [],
    obszary: [],
    uslugi: [],
    terenZabudowy: false,
    blisko: false,
    daleko: false,
  };
  for (const r of obrysyZKonturow(linia, w, h, 12 / (px * px))) {
    const lokalny = naLewo(
      wygladz(r, 0.55 / px).map((p) => ({ x: b.minX - ZASIEG + p.x * px, y: b.maxY + ZASIEG - p.y * px })),
    );
    // Wnętrze pola jest mniejsze od budynku o połowę grubości linii.
    const rzut = odsun([lokalny], px * 0.7);
    const m2 = pole(rzut);
    if (m2 < 12 || m2 > 20_000 || odlegloscObszarow(rzut, d.obrys) > ZASIEG) continue;
    if (pole(przeciecie(rzut, d.obrys)) > 0.5 * m2)
      wynik.naDzialce.push({ powierzchnia: Math.round(m2), rodzaj: 'yes' });
    else
      wynik.budynki.push({
        rzut,
        wysokosc: m2 < 45 ? 3 : m2 < 260 ? 8.5 : 12,
        wysokoscZ: 'szacunek',
        mieszkalny: m2 >= 45,
      });
  }
  wynik.terenZabudowy = wynik.budynki.length >= 4;
  return wynik;
}
