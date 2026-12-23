import { timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname } from 'node:path';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { ZodError } from 'zod';
import { badajDzialke, type CzescBadania, limityDlaSymbolu, plikDlaStrony } from './api.js';
import { BladZrodla } from './data/http.js';
import { Schowek, spisStrony, TYPY } from './pliki.js';
import { utworzSerwer } from './server.js';
import { zastrzezenie } from './tools/tekst.js';
import { WERSJA } from './zasoby.js';

export interface OpcjeHttp {
  port?: number;
  host?: string;
  /** Adres, pod którym serwer widać z internetu, np. https://dzialki.example.pl */
  adresPubliczny?: string;
  /** Gdy ustawiony, wymagany w nagłówku Authorization albo na końcu ścieżki /mcp/<token>. */
  token?: string;
  /** Zapytań na minutę z jednego adresu IP. */
  limit?: number;
  /** Katalog ze stroną (`strona/gotowa`). Gdy podany, serwer oddaje też stronę i jej API. */
  strona?: string;
}

/** Wpuszcza najwyżej `naraz` zadań; reszta czeka w kolejce, a gdy i ta jest pełna, od razu dostaje odmowę. */
class Kolejka {
  private czeka: (() => void)[] = [];
  private trwa = 0;
  constructor(
    private naraz: number,
    private maks: number,
  ) {}
  async wykonaj<T>(f: () => Promise<T>, przed?: (ile: number) => void): Promise<T> {
    if (this.trwa >= this.naraz) {
      if (this.czeka.length >= this.maks)
        throw new BladZrodla('Serwer', 'dużo osób sprawdza teraz działki. Spróbuj za kilka minut', 503);
      przed?.(this.czeka.length + 1);
      await new Promise<void>((ok) => this.czeka.push(ok));
    }
    this.trwa++;
    try {
      return await f();
    } finally {
      this.trwa--;
      this.czeka.shift()?.();
    }
  }
}

const MAKS_TRESCI = 24_000;
async function tresc(req: IncomingMessage): Promise<unknown> {
  const czesci: Buffer[] = [];
  let razem = 0;
  for await (const c of req) {
    razem += (c as Buffer).length;
    if (razem > MAKS_TRESCI) throw new BladZrodla('Zapytanie', 'jest za długie', 413);
    czesci.push(c as Buffer);
  }
  try {
    return JSON.parse(Buffer.concat(czesci).toString('utf8'));
  } catch {
    throw new BladZrodla('Zapytanie', 'to nie jest poprawny JSON', 400);
  }
}

/** Strona nie wczytuje niczego z obcych serwerów. Skrypt w treści mają tylko przykłady: to dane sceny. */
const CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'";

/** Stałe okno minutowe na adres IP. Wystarcza, żeby jeden klient nie zablokował usług GUGiK dla wszystkich. */
class Limit {
  private m = new Map<string, { n: number; od: number }>();
  constructor(private maks: number) {}
  pozwol(ip: string): boolean {
    const t = Date.now();
    const w = this.m.get(ip);
    if (!w || t - w.od > 60_000) {
      if (this.m.size > 10_000) this.m.clear();
      this.m.set(ip, { n: 1, od: t });
      return true;
    }
    return ++w.n <= this.maks;
  }
}

/** Zapytanie z niepoprawnym adresem nie może przewrócić serwera, a `new URL` rzuca wtedy wyjątek. */
function adresZapytania(url: string | undefined): URL | null {
  try {
    return new URL(`http://x${url?.startsWith('/') ? url : '/'}`);
  } catch {
    return null;
  }
}

const rowne = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

export async function uruchomHttp(o: OpcjeHttp = {}): Promise<{ port: number; zamknij: () => Promise<void> }> {
  const port = o.port ?? Number(process.env.PORT || 3333);
  const host = o.host ?? process.env.HOST ?? '127.0.0.1';
  const publiczny = (o.adresPubliczny ?? process.env.DZIALKOWIEC_ADRES_PUBLICZNY ?? '').replace(/\/+$/, '');
  const token = o.token ?? process.env.DZIALKOWIEC_TOKEN ?? '';
  const limit = new Limit(o.limit ?? Number(process.env.DZIALKOWIEC_LIMIT || 90));
  // Jedno badanie działki to kilkadziesiąt pytań do urzędów, więc strona ma niższe limity niż rozmowa.
  const limitBadan = new Limit(Number(process.env.DZIALKOWIEC_LIMIT_BADAN || 12));
  const badania = new Kolejka(Number(process.env.DZIALKOWIEC_BADAN_NARAZ || 6), 40);
  const raporty = new Kolejka(1, 12);
  const katalogStrony = o.strona ?? process.env.DZIALKOWIEC_STRONA ?? '';
  const strona = katalogStrony ? await spisStrony(katalogStrony) : null;
  const schowek = new Schowek();
  const lokalny = ['127.0.0.1', 'localhost', '::1'].includes(host) && !publiczny;
  const dobryHost = localhostHostValidation();
  const dobryOrigin = localhostOriginValidation();
  let baza = publiczny;

  const mcp = createMcpHandler(() =>
    utworzSerwer({
      zapisz: async (_, pliki) => {
        const k = await schowek.dodaj(pliki);
        return pliki.map((p) => ({
          nazwa: p.nazwa,
          uri: `${baza}/pliki/${k}/${encodeURIComponent(p.nazwa)}`,
          mime: p.mime,
        }));
      },
    }),
  );
  const obsluga = toNodeHandler(mcp);

  const odpowiedz = (
    res: ServerResponse,
    kod: number,
    tresc: string,
    typ = 'text/plain; charset=utf-8',
    naglowki: Record<string, string> = {},
  ) => {
    res.writeHead(kod, {
      'content-type': typ,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
      ...naglowki,
    });
    res.end(tresc);
  };
  const adresIp = (req: IncomingMessage) =>
    // Za serwerem pośredniczącym prawdziwy adres jest w nagłówku; ufamy mu tylko wtedy, gdy podano adres publiczny.
    (publiczny &&
      String(req.headers['x-forwarded-for'] ?? '')
        .split(',')[0]
        ?.trim()) ||
    req.socket.remoteAddress ||
    '?';

  /** API strony: badanie działki strumieniem, limity dla podanego symbolu i pojedynczy plik raportu. */
  async function api(req: IncomingMessage, res: ServerResponse, nazwa: string, ip: string): Promise<void> {
    if (!strona) return odpowiedz(res, 404, 'API strony jest wyłączone');
    if (req.method !== 'POST') return odpowiedz(res, 405, 'Użyj POST', undefined, { allow: 'POST' });
    if (!limitBadan.pozwol(ip))
      return odpowiedz(res, 429, 'Dużo zapytań naraz z tego adresu. Odczekaj minutę.', undefined, {
        'retry-after': '60',
      });
    const json = (kod: number, dane: unknown) =>
      odpowiedz(res, kod, JSON.stringify(dane), 'application/json; charset=utf-8', { 'cache-control': 'no-store' });
    const powod = (e: unknown): { kod: number; blad: string } =>
      e instanceof BladZrodla
        ? { kod: e.status && e.status >= 400 && e.status < 600 ? e.status : 502, blad: e.message }
        : e instanceof ZodError
          ? { kod: 400, blad: 'Zapytanie ma niepoprawne dane' }
          : { kod: 500, blad: 'Nieoczekiwany błąd. Spróbuj ponownie' };
    let dane: unknown;
    try {
      dane = await tresc(req);
      if (nazwa === 'limity') return json(200, await badania.wykonaj(() => limityDlaSymbolu(dane)));
      if (nazwa === 'plik') {
        const p = await raporty.wykonaj(() => plikDlaStrony(dane));
        res.writeHead(200, {
          'content-type': p.mime,
          'content-length': p.dane.length,
          'content-disposition': `attachment; filename="${p.nazwa}"`,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        });
        res.end(p.dane);
        return;
      }
    } catch (e) {
      const p = powod(e);
      if (p.kod >= 500 && !(e instanceof BladZrodla)) console.error(e);
      return json(p.kod, { blad: p.blad });
    }
    if (nazwa !== 'dzialka') return odpowiedz(res, 404, 'Nie ma takiego adresu');

    const q = (dane as { q?: unknown }).q;
    if (typeof q !== 'string' || q.trim().length < 3 || q.length > 4000)
      return json(400, { blad: 'Podaj numer działki, adres albo współrzędne' });
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      // Serwer pośredniczący ma przekazywać części od razu, a nie zbierać całość.
      'x-accel-buffering': 'no',
    });
    const wyslij = (c: CzescBadania) => {
      if (!res.writableEnded && !res.destroyed) res.write(`${JSON.stringify(c)}\n`);
    };
    try {
      await badania.wykonaj(
        () => badajDzialke(q, wyslij),
        (przed) => wyslij({ c: 'kolejka', przed }),
      );
    } catch (e) {
      if (!(e instanceof BladZrodla)) console.error(e);
      wyslij({ c: 'blad', blad: powod(e).blad });
    }
    wyslij({ c: 'koniec' });
    res.end();
  }

  const serwer = createServer((req, res) => {
    const url = adresZapytania(req.url);
    if (!url) return odpowiedz(res, 400, 'Niepoprawny adres');
    if (lokalny && (!dobryHost(req, res) || !dobryOrigin(req, res))) return;
    if (!lokalny) {
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('access-control-expose-headers', 'mcp-session-id, mcp-protocol-version');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-methods': 'GET, POST, DELETE, OPTIONS',
        'access-control-allow-headers':
          'content-type, authorization, accept, mcp-session-id, mcp-protocol-version, mcp-method, mcp-name, last-event-id',
        'access-control-max-age': '86400',
      });
      res.end();
      return;
    }
    if (url.pathname === '/zdrowie')
      return odpowiedz(res, 200, JSON.stringify({ ok: true, wersja: WERSJA }), 'application/json');
    if (url.pathname.startsWith('/api/')) {
      void api(req, res, url.pathname.slice(5), adresIp(req)).catch((e) => {
        console.error(e);
        if (!res.headersSent) odpowiedz(res, 500, 'Błąd serwera');
        else res.end();
      });
      return;
    }
    const zeStrony = req.method === 'GET' || req.method === 'HEAD' ? strona?.get(url.pathname) : undefined;
    if (zeStrony) {
      void readFile(zeStrony.plik).then(
        (dane) => {
          res.writeHead(200, {
            'content-type': zeStrony.typ,
            'content-length': dane.length,
            'cache-control': 'public, max-age=300',
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
            'content-security-policy': CSP,
          });
          res.end(req.method === 'HEAD' ? undefined : dane);
        },
        () => odpowiedz(res, 404, 'Nie ma takiej strony'),
      );
      return;
    }
    if (url.pathname === '/')
      return odpowiedz(res, 200, `Działkowiec MCP ${WERSJA}\nAdres dla klienta MCP: ${baza}/mcp\n${zastrzezenie()}\n`);

    const plik = url.pathname.match(/^\/pliki\/([\w-]{20,})\/([\w.-]+)$/);
    if (plik && req.method === 'GET') {
      const [, klucz = '', nazwa = ''] = plik;
      void schowek.wez(klucz, nazwa).then((dane) => {
        if (!dane) return odpowiedz(res, 404, 'Plik wygasł albo nie istnieje. Poproś o nowy raport.');
        const mime = TYPY[extname(nazwa)] ?? 'application/octet-stream';
        res.writeHead(200, {
          'content-type': mime,
          'content-length': dane.length,
          'cache-control': 'private, max-age=3600',
          'x-content-type-options': 'nosniff',
          'x-robots-tag': 'noindex',
          // Raport to samodzielny dokument: bez dostępu do sieci i bez osadzania w obcych stronach.
          'content-security-policy':
            "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; frame-ancestors 'none'",
          ...(mime.startsWith('text/html') ? {} : { 'content-disposition': `attachment; filename="${nazwa}"` }),
        });
        res.end(dane);
      });
      return;
    }

    const sciezka = url.pathname.match(/^\/mcp(?:\/([\w-]+))?\/?$/);
    if (!sciezka) return odpowiedz(res, 404, 'Nie ma takiej strony. Serwer MCP działa pod /mcp');
    if (token) {
      const podany = sciezka[1] ?? String(req.headers.authorization ?? '').replace(/^Bearer /i, '');
      if (!rowne(podany, token))
        return odpowiedz(res, 401, 'Brak dostępu: podaj token.', undefined, { 'www-authenticate': 'Bearer' });
    }
    if (!limit.pozwol(adresIp(req)))
      return odpowiedz(res, 429, 'Zbyt wiele zapytań. Spróbuj za minutę.', undefined, { 'retry-after': '60' });
    Promise.resolve(obsluga(req, res)).catch((e) => {
      console.error(e);
      if (!res.headersSent) odpowiedz(res, 500, 'Błąd serwera');
    });
  });
  serwer.requestTimeout = 120_000;
  await new Promise<void>((ok, zle) => {
    serwer.once('error', zle);
    serwer.listen(port, host, ok);
  });
  const uzyty = (serwer.address() as AddressInfo).port;
  baza ||= `http://${host === '0.0.0.0' ? 'localhost' : host}:${uzyty}`;
  console.error(`Działkowiec MCP ${WERSJA}: ${baza}/mcp${token ? ' (wymagany token)' : ''}`);
  const zamknij = async () => {
    await mcp.close();
    await new Promise<void>((ok) => {
      serwer.close(() => ok());
      serwer.closeAllConnections();
    });
  };
  for (const sygnal of ['SIGINT', 'SIGTERM'] as const)
    process.once(sygnal, () => void zamknij().then(() => process.exit(0)));
  return { port: uzyty, zamknij };
}
