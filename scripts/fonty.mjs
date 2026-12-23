// Zamiana WOFF na TTF, bo rasteryzator SVG nie czyta WOFF. WOFF to tabele TTF spakowane zlibem.
import { inflateSync } from 'node:zlib';

export function woffNaTtf(woff) {
  if (woff.toString('latin1', 0, 4) !== 'wOFF') throw new Error('To nie jest plik WOFF');
  const flavor = woff.readUInt32BE(4);
  const n = woff.readUInt16BE(12);
  const tabele = [];
  for (let i = 0; i < n; i++) {
    const o = 44 + i * 20;
    const [offset, comp, orig, suma] = [4, 8, 12, 16].map((k) => woff.readUInt32BE(o + k));
    const surowe = woff.subarray(offset, offset + comp);
    tabele.push({ tag: woff.subarray(o, o + 4), dane: comp < orig ? inflateSync(surowe) : surowe, suma, orig });
  }
  const naglowek = Buffer.alloc(12 + 16 * n);
  const log = Math.floor(Math.log2(n));
  naglowek.writeUInt32BE(flavor, 0);
  naglowek.writeUInt16BE(n, 4);
  naglowek.writeUInt16BE(16 * 2 ** log, 6);
  naglowek.writeUInt16BE(log, 8);
  naglowek.writeUInt16BE(16 * n - 16 * 2 ** log, 10);
  let pozycja = naglowek.length;
  const czesci = [naglowek];
  tabele.forEach((t, i) => {
    const o = 12 + i * 16;
    t.tag.copy(naglowek, o);
    naglowek.writeUInt32BE(t.suma, o + 4);
    naglowek.writeUInt32BE(pozycja, o + 8);
    naglowek.writeUInt32BE(t.orig, o + 12);
    const dopelnienie = Buffer.alloc((4 - (t.orig % 4)) % 4);
    czesci.push(t.dane, dopelnienie);
    pozycja += t.orig + dopelnienie.length;
  });
  return Buffer.concat(czesci);
}
