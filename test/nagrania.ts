import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { afterAll, beforeAll } from 'vitest';

/**
 * Odtwarza prawdziwe odpowiedzi usług z pliku, więc test całego serwera nie potrzebuje sieci.
 * Nowe nagranie: NAGRAJ=1 npx vitest run --project unit test/serwer.test.ts
 * Same brakujące odpowiedzi: NAGRAJ=dopisz, z tym samym poleceniem.
 */
interface Nagranie {
  status: number;
  typ: string;
  dane: string;
}

/** Rejestr cen podaje notariusza, numer aktu i adres. Do repozytorium trafia tylko to, czego używa kod. */
const bezDanychOsobowych = (dane: Buffer, typ: string): Buffer =>
  /xml/.test(typ)
    ? Buffer.from(
        dane
          .toString('utf8')
          .replace(/<ms:(DOK_TWORCA|DOK_OZNACZENIE|NIER_OPIS|DZI_ADRES|LOK_ADRES)>[^<]*</g, '<ms:$1>-<'),
      )
    : dane;

export function uzyjNagran(nazwa: string): void {
  const plik = new URL(`./nagrania/${nazwa}.json.gz`, import.meta.url);
  const nagrywaj = !!process.env.NAGRAJ;
  const prawdziwy = globalThis.fetch;
  const zbior: Record<string, Nagranie> =
    process.env.NAGRAJ !== '1' && existsSync(plik) ? JSON.parse(gunzipSync(readFileSync(plik)).toString('utf8')) : {};
  const klucz = (url: string, body: unknown) =>
    createHash('sha1')
      .update(`${url}\n${body ?? ''}`)
      .digest('hex')
      .slice(0, 16);

  beforeAll(() => {
    globalThis.fetch = async (wejscie, init) => {
      const url = wejscie instanceof Request ? wejscie.url : String(wejscie);
      const k = klucz(url, init?.body);
      if (nagrywaj && !zbior[k]) {
        const r = await prawdziwy(wejscie, init);
        const typ = r.headers.get('content-type') ?? '';
        zbior[k] = {
          status: r.status,
          typ,
          dane: bezDanychOsobowych(Buffer.from(await r.arrayBuffer()), typ).toString('base64'),
        };
      }
      const n = zbior[k];
      if (!n) throw new Error(`Brak nagrania dla ${url.slice(0, 160)}`);
      return new Response(Buffer.from(n.dane, 'base64'), { status: n.status, headers: { 'content-type': n.typ } });
    };
  });
  afterAll(() => {
    globalThis.fetch = prawdziwy;
    if (nagrywaj) writeFileSync(plik, gzipSync(JSON.stringify(zbior), { level: 9 }));
  });
}
