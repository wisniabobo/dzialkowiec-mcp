import './dopelnienia.js';
import { PNG } from 'pngjs';
import { extractImages, getDocumentProxy } from 'unpdf';

/** Strona zeskanowanej uchwały jako obraz, który przeczyta model. */
export interface StronaSkanu {
  nr: number;
  png: Buffer;
}

/** Szerokość, przy której maszynopis A4 jest czytelny, a obraz nie zjada rozmowy. */
const SZEROKOSC = 1000;
export const STRON_NARAZ = 3;

interface Obraz {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/** Jasność piksela 0–255 niezależnie od tego, czy skan ma 1 bit, odcienie szarości czy kolor. */
function jasnosc(o: Obraz): (x: number, y: number) => number {
  const { width: w, height: h, data: d } = o;
  const kanaly = d.length / (w * h);
  if (kanaly >= 3)
    return (x, y) => {
      const i = (y * w + x) * Math.floor(kanaly);
      return ((d[i] as number) * 3 + (d[i + 1] as number) * 6 + (d[i + 2] as number)) / 10;
    };
  if (kanaly >= 1) return (x, y) => d[y * w + x] as number;
  const wiersz = Math.ceil(w / 8);
  return (x, y) => ((((d[y * wiersz + (x >> 3)] as number) ?? 0) >> (7 - (x & 7))) & 1 ? 255 : 0);
}

/** Skaner dzieli czasem stronę na paski; sklejamy te o tej samej szerokości, w kolejności z pliku. */
function sklej(obrazy: Obraz[]): { width: number; height: number; piksel: (x: number, y: number) => number } | null {
  const najszerszy = Math.max(0, ...obrazy.map((o) => o.width));
  if (najszerszy < 600) return null;
  const paski = obrazy.filter((o) => Math.abs(o.width - najszerszy) <= 2);
  const najwyzszy = paski.reduce((a, b) => (b.height > a.height ? b : a));
  const uzyte = najwyzszy.height > najszerszy ? [najwyzszy] : paski;
  const czytaj = uzyte.map((o) => ({ h: o.height, f: jasnosc(o) }));
  return {
    width: Math.min(...uzyte.map((o) => o.width)),
    height: uzyte.reduce((s, o) => s + o.height, 0),
    piksel: (x, y) => {
      let yy = y;
      for (const c of czytaj) {
        if (yy < c.h) return c.f(x, yy);
        yy -= c.h;
      }
      return 255;
    },
  };
}

export async function stronySkanu(dane: Buffer, strony: number[]): Promise<{ razem: number; strony: StronaSkanu[] }> {
  const pdf = await getDocumentProxy(new Uint8Array(dane));
  const wynik: StronaSkanu[] = [];
  for (const nr of strony.filter((s) => s >= 1 && s <= pdf.numPages).slice(0, STRON_NARAZ)) {
    const o = sklej((await extractImages(pdf, nr)) as unknown as Obraz[]);
    if (o) wynik.push({ nr, png: pomniejsz(o) });
  }
  return { razem: pdf.numPages, strony: wynik };
}

/** Uśrednia kwadraty pikseli i zostawia 16 odcieni: litery zostają ostre, a plik maleje kilka razy. */
function pomniejsz(o: { width: number; height: number; piksel: (x: number, y: number) => number }): Buffer {
  const k = Math.max(1, o.width / SZEROKOSC);
  const [w, h] = [Math.floor(o.width / k), Math.floor(o.height / k)];
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [x0, y0] = [Math.floor(x * k), Math.floor(y * k)];
      const [x1, y1] = [Math.max(x0 + 1, Math.floor((x + 1) * k)), Math.max(y0 + 1, Math.floor((y + 1) * k))];
      let s = 0;
      for (let b = y0; b < y1; b++) for (let a = x0; a < x1; a++) s += o.piksel(a, b);
      const v = Math.round(s / ((x1 - x0) * (y1 - y0)) / 17) * 17;
      const i = (y * w + x) * 4;
      png.data[i] = png.data[i + 1] = png.data[i + 2] = v;
      png.data[i + 3] = 255;
    }
  return PNG.sync.write(png, { colorType: 0 });
}

/** „6-8”, „3, 5” → numery stron. */
export function numeryStron(s: string | undefined): number[] {
  const wynik: number[] = [];
  for (const [, a, b] of (s ?? '').matchAll(/(\d{1,4})(?:\s*[-–]\s*(\d{1,4}))?/g))
    for (let i = Number(a); i <= Number(b ?? a) && wynik.length < STRON_NARAZ; i++) wynik.push(i);
  return wynik.length ? wynik : [1, 2];
}
