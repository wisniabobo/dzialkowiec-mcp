/**
 * Rejestr wniosków i decyzji o pozwoleniu na budowę (GUNB, dane publiczne), wszystkie województwa.
 * Pobiera spakowane pliki CSV. Liczenie statystyk jest w 4-wzorce.mjs, bez nazwisk projektantów i inwestorów.
 *
 *   node nauka/3-pozwolenia.mjs <katalog-danych> [ile-naraz]
 */
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gotowy, NAZWY_WOJEWODZTW, pobierz, pula } from './wspolne.mjs';

const KATALOG = join(process.argv[2] ?? 'dane-nauka', 'pozwolenia');
mkdirSync(KATALOG, { recursive: true });
await pula(Object.values(NAZWY_WOJEWODZTW), Number(process.argv[3] ?? 3), async (w) => {
  const cel = join(KATALOG, `${w}.zip`);
  if (gotowy(cel)) return;
  const dane = await pobierz(`https://wyszukiwarka.gunb.gov.pl/pliki_pobranie/wynik_${w}.zip`, { limit: 600_000 });
  if (!dane) return console.log(`BRAK ${w}`);
  writeFileSync(`${cel}.czesc`, dane);
  renameSync(`${cel}.czesc`, cel);
  console.log(`${w} ${(dane.length / 1e6).toFixed(1)} MB`);
});
console.log('KONIEC pozwolenia');
