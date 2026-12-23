/**
 * Obrysy budynków z BDOT10k (GUGiK) dla wybranych powiatów.
 * Z paczki powiatu ściąga tylko warstwę budynków (żądania Range), liczy wymiary i nie zapisuje współrzędnych.
 *
 *   node nauka/2-budynki.mjs <katalog-danych> [ile-naraz] [powiat powiat …]
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { inflateRawSync } from 'node:zlib';
import { gotowy, POWIATY, pobierz, pula, zapis } from './wspolne.mjs';

const KATALOG = join(process.argv[2] ?? 'dane-nauka', 'budynki');
const WYBRANE = process.argv.slice(4);
mkdirSync(KATALOG, { recursive: true });

/** Wycina jeden plik ze zdalnego archiwum ZIP bez pobierania całości. */
async function plikZArchiwum(url, wzorzec) {
  const zakres = (od, doo) => pobierz(url, { headers: { range: `bytes=${od}-${doo}` }, limit: 300_000 });
  const glowa = await fetch(url, { method: 'HEAD', headers: { 'user-agent': 'mcp-server/1.0' } });
  if (!glowa.ok) return null;
  const rozmiar = Number(glowa.headers.get('content-length'));
  const ogon = await zakres(Math.max(0, rozmiar - 66_000), rozmiar - 1);
  const eocd = ogon.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  const [dlugosc, poczatek] = [ogon.readUInt32LE(eocd + 12), ogon.readUInt32LE(eocd + 16)];
  const spis = await zakres(poczatek, poczatek + dlugosc - 1);
  for (let p = 0; p < spis.length; ) {
    const [spakowany, n, e, k, gdzie] = [
      spis.readUInt32LE(p + 20),
      spis.readUInt16LE(p + 28),
      spis.readUInt16LE(p + 30),
      spis.readUInt16LE(p + 32),
      spis.readUInt32LE(p + 42),
    ];
    if (wzorzec.test(spis.toString('utf8', p + 46, p + 46 + n))) {
      const naglowek = await zakres(gdzie, gdzie + 29);
      const start = gdzie + 30 + naglowek.readUInt16LE(26) + naglowek.readUInt16LE(28);
      return inflateRawSync(await zakres(start, start + spakowany - 1));
    }
    p += 46 + n + e + k;
  }
  return null;
}

/** Pierścienie z geometrii GeoPackage (nagłówek GP i standardowe WKB). */
function pierscienie(b) {
  let p = 8 + [0, 32, 48, 48, 64][(b[3] >> 1) & 7];
  const wynik = [];
  const czytaj = () => {
    const le = b[p] === 1;
    const u32 = (o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
    const f64 = (o) => (le ? b.readDoubleLE(o) : b.readDoubleBE(o));
    const typ = u32(p + 1);
    const wymiary = 2 + (typ > 1000 ? 1 : 0);
    p += 5;
    const ile = u32(p);
    p += 4;
    if (typ % 1000 === 6) for (let i = 0; i < ile; i++) czytaj();
    else if (typ % 1000 === 3)
      for (let i = 0; i < ile; i++) {
        const n = u32(p);
        p += 4;
        const r = [];
        for (let j = 0; j < n; j++, p += 8 * wymiary) r.push([f64(p), f64(p + 8)]);
        wynik.push({ punkty: r, dziura: i > 0 });
      }
  };
  czytaj();
  return wynik;
}

const pole = (r) =>
  Math.abs(r.reduce((s, [x, y], i) => s + x * r[(i + 1) % r.length][1] - r[(i + 1) % r.length][0] * y, 0)) / 2;
const obwod = (r) =>
  r.reduce((s, [x, y], i) => s + Math.hypot(r[(i + 1) % r.length][0] - x, r[(i + 1) % r.length][1] - y), 0);

/** Najmniejszy prostokąt opisany: próbujemy kierunków wszystkich boków. */
function prostokat(r) {
  let naj = [Infinity, 0, 0];
  for (let i = 0; i < r.length - 1; i++) {
    const [dx, dy] = [r[i + 1][0] - r[i][0], r[i + 1][1] - r[i][1]];
    const d = Math.hypot(dx, dy);
    if (d < 1) continue;
    const [c, s] = [dx / d, dy / d];
    const u = r.map(([x, y]) => x * c + y * s);
    const v = r.map(([x, y]) => y * c - x * s);
    const [a, b] = [Math.max(...u) - Math.min(...u), Math.max(...v) - Math.min(...v)];
    if (a * b < naj[0]) naj = [a * b, Math.min(a, b), Math.max(a, b)];
  }
  return naj;
}

await pula(WYBRANE.length ? WYBRANE : POWIATY, Number(process.argv[3] ?? 3), async (powiat) => {
  const cel = join(KATALOG, `${powiat}.tsv.gz`);
  if (gotowy(cel)) return;
  const url = `https://opendata.geoportal.gov.pl/bdot10k/schemat2021/GPKG/${powiat.slice(0, 2)}/${powiat}_GPKG.zip`;
  const baza = await plikZArchiwum(url, /BUBD_A\.gpkg$/);
  if (!baza) return console.log(`BRAK ${powiat}`);
  const tymczasowy = mkdtempSync(join(tmpdir(), 'bdot-'));
  const plik = zapis(cel);
  let ile = 0;
  try {
    writeFileSync(join(tymczasowy, 'b.gpkg'), baza);
    const db = new DatabaseSync(join(tymczasowy, 'b.gpkg'), { readOnly: true });
    const wiersze = db
      .prepare(
        'select geometria g, IDEGIB id, LICZBAKONDYGNACJI k, FUNKCJAOGOLNABUDYNKU f, PRZEWAZAJACAFUNKCJABUDYNKU p, KATEGORIAISTNIENIA i from OT_BUBD_A',
      )
      .iterate();
    for (const w of wiersze) {
      if (!w.g || !/eksploat/i.test(w.i ?? 'eksploatowany')) continue;
      const cz = pierscienie(Buffer.from(w.g));
      const glowny = cz.filter((c) => !c.dziura).sort((a, b) => pole(b.punkty) - pole(a.punkty))[0];
      if (!glowny) continue;
      const pz = cz.reduce((s, c) => s + (c.dziura ? -1 : 1) * pole(c.punkty), 0);
      const [opisany, szer, dl] = prostokat(glowny.punkty);
      plik.wiersz([
        w.id ?? '',
        w.k ?? '',
        w.f ?? '',
        w.p ?? '',
        pz.toFixed(1),
        cz.reduce((s, c) => s + obwod(c.punkty), 0).toFixed(1),
        szer.toFixed(1),
        dl.toFixed(1),
        (pz / opisany).toFixed(3),
      ]);
      ile++;
    }
    db.close();
  } finally {
    rmSync(tymczasowy, { recursive: true, force: true });
  }
  await plik.zamknij();
  console.log(`${powiat} ${ile}`);
});
console.log('KONIEC budynki');
