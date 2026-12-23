import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { localhostHostValidation, localhostOriginValidation, toNodeHandler } from '@modelcontextprotocol/node';
import { createMcpHandler } from '@modelcontextprotocol/server';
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
}

const DOBA = 24 * 60 * 60_000;
const MAKS_PLIKOW = 200 * 1024 * 1024;

/** Raporty w trybie HTTP żyją w pamięci przez dobę pod adresem nie do odgadnięcia. */
class Schowek {
  private m = new Map<
    string,
    { pliki: Map<string, { dane: Buffer; mime: string }>; doKiedy: number; rozmiar: number }
  >();
  dodaj(pliki: { nazwa: string; dane: Buffer; mime: string }[]): string {
    const klucz = randomBytes(18).toString('base64url');
    this.m.set(klucz, {
      pliki: new Map(pliki.map((p) => [p.nazwa, { dane: p.dane, mime: p.mime }])),
      doKiedy: Date.now() + DOBA,
      rozmiar: pliki.reduce((s, p) => s + p.dane.length, 0),
    });
    let razem = [...this.m.values()].reduce((s, v) => s + v.rozmiar, 0);
    for (const [k, v] of this.m) {
      if (v.doKiedy > Date.now() && razem <= MAKS_PLIKOW) break;
      this.m.delete(k);
      razem -= v.rozmiar;
    }
    return klucz;
  }
  wez(klucz: string, nazwa: string) {
    const v = this.m.get(klucz);
    return v && v.doKiedy > Date.now() ? v.pliki.get(nazwa) : undefined;
  }
}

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
  const schowek = new Schowek();
  const lokalny = ['127.0.0.1', 'localhost', '::1'].includes(host) && !publiczny;
  const dobryHost = localhostHostValidation();
  const dobryOrigin = localhostOriginValidation();
  let baza = publiczny;

  const mcp = createMcpHandler(() =>
    utworzSerwer({
      zapisz: async (_, pliki) => {
        const k = schowek.dodaj(pliki);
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

  const serwer = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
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
    if (url.pathname === '/')
      return odpowiedz(res, 200, `Działkowiec MCP ${WERSJA}\nAdres dla klienta MCP: ${baza}/mcp\n${zastrzezenie()}\n`);

    const plik = url.pathname.match(/^\/pliki\/([\w-]{20,})\/([^/]+)$/);
    if (plik && req.method === 'GET') {
      const p = schowek.wez(plik[1] as string, decodeURIComponent(plik[2] as string));
      if (!p) return odpowiedz(res, 404, 'Plik wygasł albo nie istnieje. Poproś o nowy raport.');
      res.writeHead(200, {
        'content-type': p.mime,
        'content-length': p.dane.length,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff',
        'x-robots-tag': 'noindex',
        // Raport to samodzielny dokument: bez dostępu do sieci i bez osadzania w obcych stronach.
        'content-security-policy':
          "default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; frame-ancestors 'none'",
        ...(p.mime.startsWith('text/html') ? {} : { 'content-disposition': `attachment; filename="${plik[2]}"` }),
      });
      res.end(p.dane);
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
