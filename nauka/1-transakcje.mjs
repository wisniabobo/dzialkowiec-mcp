/**
 * Transakcje lokali, domów i budynków użytkowych z Rejestru Cen Nieruchomości (usługa WFS GUGiK), cały kraj.
 * Zapisuje identyfikator, funkcję, izby, kondygnację, powierzchnie, rok i rynek.
 * Nazwisk notariuszy, adresów, numerów aktów i cen nie zapisuje.
 *
 *   node nauka/1-transakcje.mjs <katalog-danych> [ile-naraz] [lokale|domy|uzytkowe]
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gotowy, POWIATY, poleRcn, policzRcn, pula, rekordyRcn, rokRcn, warunek, wierszyW, zapis } from './wspolne.mjs';

const KATALOG = process.argv[2] ?? 'dane-nauka';
const RYNEK = { rynekPierwotny: 'P', rynekWtorny: 'W' };
const pola = (r, nazwy) => nazwy.map((n) => poleRcn(r, n));

const WARSTWY = [
  {
    nazwa: 'lokale',
    warstwa: 'lokale',
    pola: ['LOK_ID_LOKALU', 'LOK_FUNKCJA', 'LOK_LICZBA_IZB', 'LOK_NR_KOND', 'LOK_POW_UZYT', 'LOK_POW_PRZYN'],
    warunek: '',
  },
  {
    // Budynki mieszkalne wielkości domu; bloki liczymy z lokali.
    nazwa: 'domy',
    warstwa: 'budynki',
    pola: ['BUD_ID_BUDYNKU', 'BUD_POW_UZYT'],
    warunek:
      warunek('BUD_RODZAJ', 'EqualTo', 'mieszkalny') +
      warunek('BUD_POW_UZYT', 'GreaterThan', 50) +
      warunek('BUD_POW_UZYT', 'LessThan', 400),
  },
  {
    nazwa: 'uzytkowe',
    warstwa: 'budynki',
    pola: ['BUD_ID_BUDYNKU', 'BUD_POW_UZYT', 'BUD_RODZAJ'],
    warunek: `<fes:Or>${['biurowy', 'handlowoUslugowy', 'przemyslowy', 'zbiornikiSilosyMagazyny']
      .map((r) => warunek('BUD_RODZAJ', 'EqualTo', r))
      .join('')}</fes:Or>${warunek('BUD_POW_UZYT', 'GreaterThan', 200)}`,
  },
];

for (const w of WARSTWY.filter((x) => !process.argv[4] || x.nazwa === process.argv[4])) {
  const katalog = join(KATALOG, w.nazwa);
  mkdirSync(katalog, { recursive: true });
  let razem = 0;
  await pula(POWIATY, Number(process.argv[3] ?? 4), async (powiat) => {
    const cel = join(katalog, `${powiat}.tsv.gz`);
    const spodziewane = await policzRcn(w.warstwa, powiat, w.warunek);
    if (!spodziewane) return;
    if (gotowy(cel) && wierszyW(cel) >= spodziewane * 0.99) {
      razem += wierszyW(cel);
      return;
    }
    const plik = zapis(cel);
    let ile = 0;
    for await (const r of rekordyRcn(w.warstwa, powiat, `${w.pola},DOK_DATA,TRAN_RODZAJ_RYNKU`, w.warunek)) {
      plik.wiersz([...pola(r, w.pola), rokRcn(r), RYNEK[poleRcn(r, 'TRAN_RODZAJ_RYNKU')] ?? '']);
      ile++;
    }
    await plik.zamknij();
    razem += ile;
    console.log(
      `${w.nazwa} ${powiat} ${ile}/${spodziewane}${ile < spodziewane * 0.99 ? ' NIEPEŁNE' : ''} (razem ${razem})`,
    );
  });
  console.log(`KONIEC ${w.nazwa}: ${razem}`);
}
