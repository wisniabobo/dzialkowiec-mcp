/** Składa klatki w animowany PNG (APNG), który GitHub pokazuje w README. Bez dodatkowych bibliotek. */
import { deflateSync } from 'node:zlib';

const TABLICA = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (b: Uint8Array): number => {
  let c = 0xffffffff;
  for (const x of b) c = (TABLICA[(c ^ x) & 255] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const blok = (typ: string, dane: Buffer): Buffer => {
  const w = Buffer.alloc(12 + dane.length);
  w.writeUInt32BE(dane.length, 0);
  w.write(typ, 4, 'latin1');
  dane.copy(w, 8);
  w.writeUInt32BE(crc(w.subarray(4, 8 + dane.length)), 8 + dane.length);
  return w;
};

/** Barwa zapisana na 15 bitach, po 5 na składową. */
const piatki = (d: Uint8Array, i: number): number =>
  (((d[i] as number) >> 3) << 10) | (((d[i + 1] as number) >> 3) << 5) | ((d[i + 2] as number) >> 3);

export interface Klatka {
  width: number;
  height: number;
  /** RGBA; wszystkie klatki tej samej wielkości. */
  data: Uint8Array;
}

export function apng(klatki: Klatka[], opoznienieMs: number): Buffer {
  const { width: w, height: h } = klatki[0] as Klatka;
  // Rysunek ma mało barw, więc paleta 256 kolorów wystarcza i zmniejsza plik kilka razy.
  const licznik = new Map<number, number>();
  for (const k of klatki)
    for (let i = 0; i < k.data.length; i += 4) {
      const c = piatki(k.data, i);
      licznik.set(c, (licznik.get(c) ?? 0) + 1);
    }
  const paleta = [...licznik]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 256)
    .map(([c]) => c);
  const rgb = (c: number) =>
    [(c >> 10) << 3, ((c >> 5) & 31) << 3, (c & 31) << 3].map((v) => v | (v >> 5)) as [number, number, number];
  const barwy = paleta.map(rgb);
  const numer = new Map(paleta.map((c, i) => [c, i]));
  const najblizszy = (c: number): number => {
    const jest = numer.get(c);
    if (jest !== undefined) return jest;
    const [r, g, b] = rgb(c);
    let naj = 0;
    let m = Infinity;
    for (const [i, [x, y, z]] of barwy.entries()) {
      const d = (x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2;
      if (d < m) [m, naj] = [d, i];
    }
    numer.set(c, naj);
    return naj;
  };
  const wiersze = (k: Klatka): Buffer => {
    const surowe = Buffer.alloc((w + 1) * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const c = piatki(k.data, i);
        surowe[y * (w + 1) + 1 + x] = najblizszy(c);
      }
    return deflateSync(surowe, { level: 9 });
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 3, 0, 0, 0], 8);
  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(klatki.length, 0);
  const plte = Buffer.from(barwy.flat());
  let nr = 0;
  const czesci = [
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    blok('IHDR', ihdr),
    blok('acTL', actl),
    blok('PLTE', plte),
  ];
  for (const [i, k] of klatki.entries()) {
    const f = Buffer.alloc(26);
    f.writeUInt32BE(nr++, 0);
    f.writeUInt32BE(w, 4);
    f.writeUInt32BE(h, 8);
    f.writeUInt16BE(opoznienieMs, 20);
    f.writeUInt16BE(1000, 22);
    czesci.push(blok('fcTL', f));
    const dane = wiersze(k);
    if (i === 0) czesci.push(blok('IDAT', dane));
    else {
      const n = Buffer.alloc(4);
      n.writeUInt32BE(nr++, 0);
      czesci.push(blok('fdAT', Buffer.concat([n, dane])));
    }
  }
  return Buffer.concat([...czesci, blok('IEND', Buffer.alloc(0))]);
}
