import { PNG } from 'pngjs';
import type { Obszar, Prostokat, Punkt } from '../geo/geometria.js';

type Kolor = [number, number, number];

function punkt(png: PNG, x: number, y: number, k: Kolor, moc: number): void {
  if (x < 0 || y < 0 || x >= png.width || y >= png.height || moc <= 0) return;
  const i = (y * png.width + x) * 4;
  const m = Math.min(1, moc);
  for (let c = 0; c < 3; c++)
    png.data[i + c] = Math.round((png.data[i + c] as number) * (1 - m) + (k[c] as number) * m);
  png.data[i + 3] = 255;
}

/** Odcinek o zadanej grubości z miękką krawędzią. */
function odcinek(png: PNG, a: Punkt, b: Punkt, grubosc: number, k: Kolor): void {
  const r = grubosc / 2;
  const x0 = Math.floor(Math.min(a.x, b.x) - r - 1);
  const x1 = Math.ceil(Math.max(a.x, b.x) + r + 1);
  const y0 = Math.floor(Math.min(a.y, b.y) - r - 1);
  const y1 = Math.ceil(Math.max(a.y, b.y) + r + 1);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const L2 = dx * dx + dy * dy || 1;
  for (let y = Math.max(0, y0); y <= Math.min(png.height - 1, y1); y++)
    for (let x = Math.max(0, x0); x <= Math.min(png.width - 1, x1); x++) {
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / L2));
      punkt(png, x, y, k, r + 0.5 - Math.hypot(x - (a.x + t * dx), y - (a.y + t * dy)));
    }
}

/** Obrys działki (EPSG:2180) na wycinku mapy: czerwona linia na białej otoczce, czytelna na każdym tle. */
export function narysujObrys(png: PNG, obrys: Obszar, r: Prostokat, grubosc = 3): void {
  const sx = png.width / (r.maxX - r.minX);
  const sy = png.height / (r.maxY - r.minY);
  const px = (p: Punkt): Punkt => ({ x: (p.x - r.minX) * sx, y: (r.maxY - p.y) * sy });
  for (const [g, k] of [
    [grubosc + 3, [255, 255, 255]],
    [grubosc, [209, 31, 47]],
  ] as [number, Kolor][])
    for (const l of obrys)
      for (let i = 0; i < l.length; i++) odcinek(png, px(l[i] as Punkt), px(l[(i + 1) % l.length] as Punkt), g, k);
}

/** Mapy gmin mają przezroczyste albo czarne pola bez danych. Oba zamieniamy na biel. */
export function naBialym(png: PNG): PNG {
  const w = new PNG({ width: png.width, height: png.height });
  for (let i = 0; i < png.width * png.height; i++) {
    const o = i * 4;
    const [r, g, b, a] = [png.data[o], png.data[o + 1], png.data[o + 2], png.data[o + 3]] as [
      number,
      number,
      number,
      number,
    ];
    const m = a / 255;
    w.data[o] = Math.round(r * m + 255 * (1 - m));
    w.data[o + 1] = Math.round(g * m + 255 * (1 - m));
    w.data[o + 2] = Math.round(b * m + 255 * (1 - m));
    w.data[o + 3] = 255;
  }
  // Czarne tło to brak danych tylko wtedy, gdy zajmuje duże, jednolite pole; pojedyncze czarne piksele to linie i napisy.
  const czarny = (i: number) =>
    (w.data[i * 4] as number) < 6 && (w.data[i * 4 + 1] as number) < 6 && (w.data[i * 4 + 2] as number) < 6;
  const blok = 8;
  for (let y = 0; y + blok <= w.height; y += blok)
    for (let x = 0; x + blok <= w.width; x += blok) {
      let ile = 0;
      for (let j = 0; j < blok; j++) for (let i = 0; i < blok; i++) if (czarny((y + j) * w.width + x + i)) ile++;
      if (ile === blok * blok)
        for (let j = 0; j < blok; j++)
          for (let i = 0; i < blok; i++)
            w.data.fill(255, ((y + j) * w.width + x + i) * 4, ((y + j) * w.width + x + i) * 4 + 3);
    }
  return w;
}
