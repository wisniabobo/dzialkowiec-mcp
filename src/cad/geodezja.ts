import { epsg2000, strefa2000, z92Na2000 } from '../geo/puwg.js';
import type { Scena, XY } from '../render/scena.js';
import { zapiszDxf } from './dxf.js';
import { przelicz, type RysunekCad, rysunekZeSceny } from './rysunek.js';

/** Koncepcja w układzie PL-2000, czyli takim, w jakim geodeta oddaje mapę do celów projektowych. */
export function rysunekGeodezyjny(s: Scena, numer = 0): RysunekCad {
  const strefa = strefa2000(s.dlugosc);
  const naPl2000 = ([x, y]: XY): XY => {
    const p = z92Na2000({ x: x + s.poczatek[0], y: y + s.poczatek[1] }, strefa);
    return [p.x, p.y];
  };
  const r = rysunekZeSceny(s, numer);
  const obrys = s.obrys.flat();
  const dol = Math.min(...obrys.map((p) => p[1]));
  const lewo = Math.min(...obrys.map((p) => p[0]));
  r.elementy.push({
    t: 'tekst',
    w: 'OPISY',
    p: [lewo, dol - 13],
    s: `Układ PL-2000, strefa ${strefa} (${epsg2000(strefa)}), jednostki: metry`,
    h: 1,
  });
  return przelicz(r, naPl2000, epsg2000(strefa));
}

export const dxfKoncepcji = (s: Scena, numer = 0): Uint8Array => zapiszDxf(rysunekGeodezyjny(s, numer));
