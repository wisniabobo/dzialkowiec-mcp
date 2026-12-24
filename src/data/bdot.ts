import { type Dzialka, doPuwg } from '../geo/dzialka.js';
import { odlegloscOdBrzegu, ramkaObszaru, wewnatrz } from '../geo/geometria.js';
import { GODZINA } from './http.js';
import { mapa, rysowany } from './ogc.js';

export const BDOT = 'https://mapy.geoportal.gov.pl/wss/service/pub/guest/kompozycja_BDOT10k_WMS/MapServer/WMSServer';
export const ZRODLO_BDOT = 'Mapa topograficzna BDOT10k (GUGiK)';

/** Warstwy urzędowej mapy topograficznej i odległość, do której szukamy [m]. */
const WARSTWY = {
  energetyka: ['LEle', 150],
  kolej: ['LKNelJ,LKNelD,LKNelW,LKZelJ,LKZelD,LKZelW,TSt', 300],
  droga: ['JAu,JDrEk,JDrG', 300],
  cmentarz: ['TerCm', 200],
  las: ['TLes', 60],
  woda: ['WPow,rz,kan', 30],
} as const;
export type WarstwaBdot = keyof typeof WARSTWY;

const MAKS_PIKSELI = 900;

export interface NaMapie {
  /** Odległość od granicy działki [m], z dokładnością do 1–2 m. Zero, gdy obiekt jest na działce, null poza zasięgiem. */
  odleglosc: number | null;
  /** Jaka część działki leży pod tym obiektem. */
  udzial: number;
}

/** Szuka obiektów jednego rodzaju na urzędowej mapie topograficznej i wokół działki. */
export async function naBdot(d: Dzialka, co: WarstwaBdot): Promise<NaMapie> {
  const [warstwy, zasieg] = WARSTWY[co];
  const obrys = d.obrys.map((r) => r.map((p) => doPuwg(d, p)));
  const b = ramkaObszaru(obrys);
  const r = { minX: b.minX - zasieg, minY: b.minY - zasieg, maxX: b.maxX + zasieg, maxY: b.maxY + zasieg };
  const [szer, wys] = [r.maxX - r.minX, r.maxY - r.minY];
  const metrow = Math.max(0.5, Math.max(szer, wys) / MAKS_PIKSELI);
  const png = await mapa(BDOT, warstwy, r, Math.round(szer / metrow), Math.round(wys / metrow), {
    zrodlo: ZRODLO_BDOT,
    waznosc: 24 * GODZINA,
    limitCzasu: 9000,
  });
  let naj = Infinity;
  let naDzialce = 0;
  for (let i = 0; i < png.width * png.height; i++) {
    if (!rysowany(png, i)) continue;
    const p = {
      x: r.minX + (((i % png.width) + 0.5) / png.width) * szer,
      y: r.maxY - ((Math.floor(i / png.width) + 0.5) / png.height) * wys,
    };
    if (wewnatrz(p, obrys)) {
      naDzialce++;
      naj = 0;
    } else if (naj > 0) naj = Math.min(naj, odlegloscOdBrzegu(p, obrys));
  }
  const piksel = (szer / png.width) * (wys / png.height);
  return { odleglosc: naj <= zasieg ? naj : null, udzial: Math.min(1, (naDzialce * piksel) / d.powierzchnia) };
}
