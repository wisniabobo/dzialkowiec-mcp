/** Wspólne drobiazgi skryptów, które zbierają dane do nauki modelu. */
import { createWriteStream, existsSync, renameSync } from 'node:fs';
import { setTimeout as czekaj } from 'node:timers/promises';
import { createGzip } from 'node:zlib';

const AGENT = process.env.DZIALKOWIEC_AGENT ?? 'mcp-server/1.0';

/** Kody powiatów w każdym województwie: zakres zwykłych powiatów i miasta na prawach powiatu. */
const WOJEWODZTWA = {
  '02': [26, [61, 62, 64, 65]],
  '04': [19, [61, 62, 63, 64]],
  '06': [20, [61, 62, 63, 64]],
  '08': [12, [61, 62]],
  10: [21, [61, 62, 63]],
  12: [19, [61, 62, 63]],
  14: [38, [61, 62, 63, 64, 65]],
  16: [11, [61]],
  18: [21, [61, 62, 63, 64]],
  20: [14, [61, 62, 63]],
  22: [16, [61, 62, 63, 64]],
  24: [17, Array.from({ length: 19 }, (_, i) => 61 + i)],
  26: [13, [61]],
  28: [19, [61, 62]],
  30: [31, [61, 62, 63, 64]],
  32: [18, [61, 62, 63]],
};

export const POWIATY = Object.entries(WOJEWODZTWA)
  .flatMap(([w, [ile, miasta]]) => [
    ...miasta.map((m) => `${w}${m}`),
    ...Array.from({ length: ile }, (_, i) => `${w}${String(i + 1).padStart(2, '0')}`),
  ])
  .sort((a, b) => Number(b.slice(2) >= '61') - Number(a.slice(2) >= '61') || a.localeCompare(b));

export const NAZWY_WOJEWODZTW = {
  '02': 'dolnoslaskie',
  '04': 'kujawsko-pomorskie',
  '06': 'lubelskie',
  '08': 'lubuskie',
  10: 'lodzkie',
  12: 'malopolskie',
  14: 'mazowieckie',
  16: 'opolskie',
  18: 'podkarpackie',
  20: 'podlaskie',
  22: 'pomorskie',
  24: 'slaskie',
  26: 'swietokrzyskie',
  28: 'warminsko-mazurskie',
  30: 'wielkopolskie',
  32: 'zachodniopomorskie',
};

/** Pobranie z ponawianiem. Serwery publiczne czasem zrywają połączenie, więc czekamy coraz dłużej. */
export async function pobierz(url, opcje = {}, prob = 6) {
  for (let i = 1; ; i++) {
    try {
      const o = await fetch(url, {
        ...opcje,
        headers: { 'user-agent': AGENT, ...opcje.headers },
        signal: AbortSignal.timeout(opcje.limit ?? 120_000),
      });
      if (o.status === 404) return null;
      if (!o.ok) throw new Error(`HTTP ${o.status}`);
      return Buffer.from(await o.arrayBuffer());
    } catch (blad) {
      if (i >= prob) throw new Error(`${blad.message} (${url.slice(0, 120)})`);
      await czekaj(1500 * i * i);
    }
  }
}

/** Wykonuje zadania po kolei, ale najwyżej `ile` naraz. */
export async function pula(zadania, ile, praca) {
  const kolejka = [...zadania];
  await Promise.all(
    Array.from({ length: ile }, async () => {
      for (let z = kolejka.shift(); z !== undefined; z = kolejka.shift()) await praca(z);
    }),
  );
}

/** Plik .tsv.gz, który pojawia się pod docelową nazwą dopiero po dokończeniu. */
export function zapis(sciezka) {
  const gz = createGzip({ level: 6 });
  const plik = createWriteStream(`${sciezka}.czesc`);
  gz.pipe(plik);
  return {
    wiersz: (pola) => gz.write(`${pola.join('\t')}\n`),
    zamknij: () =>
      new Promise((ok, zle) => {
        plik.on('finish', () => {
          renameSync(`${sciezka}.czesc`, sciezka);
          ok();
        });
        plik.on('error', zle);
        gz.end();
      }),
  };
}

export const gotowy = existsSync;
