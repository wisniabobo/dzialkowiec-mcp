import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { KONFIG } from '../config.js';

/**
 * Pamięć na dysku dla tekstów uchwał i otoczenia działek. Plik z uchwałą potrafi mieć 50 MB i iść minutę, a jego treść się nie zmienia, więc
 * drugi raz czytamy go od razu. Gdy katalog nie daje się zapisać, wszystko działa dalej, tylko wolniej.
 */
const MAKS_PLIKOW = 1500;
const KATALOG = KONFIG.pamiec ?? join(tmpdir(), 'dzialkowiec-uchwaly');
const sciezka = (klucz: string) => join(KATALOG, `${createHash('sha1').update(klucz).digest('hex')}.json`);

export async function zPamieci<T>(klucz: string, waznosc: number): Promise<T | null> {
  if (!KATALOG) return null;
  try {
    const p = sciezka(klucz);
    if (Date.now() - (await stat(p)).mtimeMs > waznosc) return null;
    return JSON.parse(await readFile(p, 'utf8')) as T;
  } catch {
    return null;
  }
}

export async function doPamieci(klucz: string, dane: unknown): Promise<void> {
  if (!KATALOG) return;
  try {
    await mkdir(KATALOG, { recursive: true, mode: 0o700 });
    const p = sciezka(klucz);
    // Zapis pod nazwą tymczasową: dwa procesy naraz nie zostawią uciętego pliku.
    const tmp = `${p}.${process.pid}`;
    await writeFile(tmp, JSON.stringify(dane), { mode: 0o600 });
    await rename(tmp, p);
    const pliki = await readdir(KATALOG);
    if (pliki.length > MAKS_PLIKOW) await posprzataj(pliki);
  } catch {
    // Brak miejsca albo praw do zapisu nie może zepsuć odpowiedzi.
  }
}

async function posprzataj(pliki: string[]): Promise<void> {
  const wiek = await Promise.all(
    pliki.filter((f) => f.endsWith('.json')).map(async (f) => ({ f, t: (await stat(join(KATALOG, f))).mtimeMs })),
  );
  wiek.sort((a, b) => a.t - b.t);
  await Promise.all(wiek.slice(0, Math.ceil(MAKS_PLIKOW / 4)).map((x) => rm(join(KATALOG, x.f), { force: true })));
}

const wToku = new Map<string, Promise<unknown>>();

/**
 * Czeka na wynik najwyżej `limit` milisekund. Praca, która nie zdążyła, trwa dalej w tle, a następne wywołanie z tym
 * samym kluczem podłącza się do niej zamiast zaczynać od nowa.
 */
export async function zaCzas<T>(klucz: string, praca: () => Promise<T>, limit: number): Promise<{ dane: T } | null> {
  let p = wToku.get(klucz) as Promise<T> | undefined;
  if (!p) {
    p = praca();
    wToku.set(klucz, p);
    const sprzataj = () => setTimeout(() => wToku.delete(klucz), 60_000).unref();
    p.then(sprzataj, () => wToku.delete(klucz));
  }
  let zegar: NodeJS.Timeout | undefined;
  const koniec = new Promise<null>((ok) => {
    zegar = setTimeout(() => ok(null), limit);
  });
  try {
    return await Promise.race([p.then((dane) => ({ dane })), koniec]);
  } finally {
    clearTimeout(zegar);
  }
}
