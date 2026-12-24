import { inflateRawSync } from 'node:zlib';

/** Plik w archiwum. Treść rozpakowuje się dopiero na żądanie i tylko w pamięci. */
export interface PlikZip {
  nazwa: string;
  czytaj: () => Buffer;
}

const KONIEC = 0x06054b50;
const WPIS = 0x02014b50;
const NAGLOWEK = 0x04034b50;
/** Największy plik po rozpakowaniu. Chroni przed archiwum, które z kilobajtów robi gigabajty. */
const MAKS = 60 * 1024 * 1024;

export const toZip = (d: Buffer): boolean => d.length > 30 && d.readUInt32LE(0) === NAGLOWEK;

/** Lista plików z katalogu na końcu archiwum. Zaszyfrowane i spakowane nietypową metodą pomijamy. */
export function plikiZip(d: Buffer): PlikZip[] {
  let k = d.length - 22;
  while (k >= 0 && k > d.length - 65_600 && d.readUInt32LE(k) !== KONIEC) k--;
  if (k < 0 || d.readUInt32LE(k) !== KONIEC) return [];
  const ile = d.readUInt16LE(k + 10);
  let p = d.readUInt32LE(k + 16);
  const wynik: PlikZip[] = [];
  for (let i = 0; i < ile && p + 46 <= d.length && d.readUInt32LE(p) === WPIS; i++) {
    const [flagi, metoda] = [d.readUInt16LE(p + 8), d.readUInt16LE(p + 10)];
    const [spakowany, rozmiar] = [d.readUInt32LE(p + 20), d.readUInt32LE(p + 24)];
    const [dlNazwy, dlDodatku, dlUwagi] = [28, 30, 32].map((o) => d.readUInt16LE(p + o)) as [number, number, number];
    const miejsce = d.readUInt32LE(p + 42);
    const nazwa = d.toString('utf8', p + 46, p + 46 + dlNazwy);
    p += 46 + dlNazwy + dlDodatku + dlUwagi;
    if (flagi & 1 || (metoda !== 0 && metoda !== 8) || rozmiar > MAKS || nazwa.endsWith('/')) continue;
    if (miejsce + 30 > d.length || d.readUInt32LE(miejsce) !== NAGLOWEK) continue;
    wynik.push({
      nazwa,
      czytaj: () => {
        const od = miejsce + 30 + d.readUInt16LE(miejsce + 26) + d.readUInt16LE(miejsce + 28);
        const dane = d.subarray(od, od + spakowany);
        return metoda === 0 ? dane : inflateRawSync(dane, { maxOutputLength: MAKS });
      },
    });
  }
  return wynik;
}
