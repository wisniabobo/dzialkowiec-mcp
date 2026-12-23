import type { PNG } from 'pngjs';
import type { Dzialka } from '../geo/dzialka.js';
import { odlegloscOdBrzegu, type Prostokat, ramkaObszaru, wewnatrz } from '../geo/geometria.js';
import { GODZINA } from './http.js';
import { mapa } from './ogc.js';

export interface Sonda {
  /** Ile pikseli rysunku wypada w działce, w metrach bieżących (przybliżenie dla linii). */
  metryWDzialce: number;
  udzial: number;
  /** Odległość najbliższego elementu od granicy; 0, gdy leży na działce; null, gdy nic nie ma w zasięgu. */
  odleglosc: number | null;
}

/**
 * Wiele usług publikuje tylko obraz mapy, bez danych. Prosimy więc o wycinek z działką
 * i sprawdzamy, które piksele wypadają w jej granicach i jak daleko jest najbliższy.
 */
export async function sonduj(
  baza: string,
  warstwa: string,
  d: Dzialka,
  margines: number,
  zrodlo: string,
  widoczny: (png: PNG, i: number) => boolean,
): Promise<Sonda> {
  const b = ramkaObszaru(d.obrys);
  const szer = b.maxX - b.minX + 2 * margines;
  const wys = b.maxY - b.minY + 2 * margines;
  // Sieci są widoczne dopiero w dużym zbliżeniu, stąd piksel nie większy niż ok. 0,4 m (do 1400 px).
  const piksel = Math.max(0.35, Math.max(szer, wys) / 1400);
  const w = Math.round(szer / piksel);
  const h = Math.round(wys / piksel);
  const r: Prostokat = {
    minX: b.minX - margines + d.poczatek.x,
    minY: b.minY - margines + d.poczatek.y,
    maxX: b.maxX + margines + d.poczatek.x,
    maxY: b.maxY + margines + d.poczatek.y,
  };
  const png = await mapa(baza, warstwa, r, w, h, { zrodlo, waznosc: 24 * GODZINA, limitCzasu: 15_000 });
  let wSrodku = 0;
  let naj = Infinity;
  let pola = 0;
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      if (!widoczny(png, y * png.width + x)) continue;
      pola++;
      const p = {
        x: b.minX - margines + ((x + 0.5) / png.width) * szer,
        y: b.maxY + margines - ((y + 0.5) / png.height) * wys,
      };
      if (wewnatrz(p, d.obrys)) wSrodku++;
      else if (naj > 0 && pola < 60_000) naj = Math.min(naj, odlegloscOdBrzegu(p, d.obrys));
    }
  const poleDzialki = d.powierzchnia / (piksel * piksel);
  return {
    metryWDzialce: wSrodku * piksel,
    udzial: wSrodku / poleDzialki,
    odleglosc: wSrodku > 3 ? 0 : naj < margines ? naj : null,
  };
}

export const niePusty = (png: PNG, i: number): boolean => {
  const o = i * 4;
  if ((png.data[o + 3] as number) < 60) return false;
  return !((png.data[o] as number) > 245 && (png.data[o + 1] as number) > 245 && (png.data[o + 2] as number) > 245);
};
