import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { KONFIG } from '../config.js';
import { BladZrodla } from './http.js';

/**
 * Pobieranie spod adresu podanego przez model lub użytkownika. Serwer może działać publicznie,
 * dlatego każdy adres (także po przekierowaniu) musi prowadzić do publicznego internetu.
 */
export function adresPrywatny(ip: string): boolean {
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  if (isIP(v4) === 4) {
    const [a, b] = v4.split('.').map(Number) as [number, number];
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b < 128) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b < 32) ||
      (a === 192 && (b === 168 || b === 0)) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  const s = ip.toLowerCase();
  return (
    s === '::' ||
    s === '::1' ||
    /^f[cd]/.test(s) ||
    /^fe[89ab]/.test(s) ||
    s.startsWith('ff') ||
    s.startsWith('64:ff9b')
  );
}

export async function sprawdzAdres(url: string, zrodlo = 'Uchwała'): Promise<URL> {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new BladZrodla(zrodlo, 'to nie jest poprawny adres', 400);
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:')
    throw new BladZrodla(zrodlo, 'dozwolone są tylko adresy http i https', 400);
  if (u.username || u.password) throw new BladZrodla(zrodlo, 'adres nie może zawierać danych logowania', 400);
  if (u.port && !['80', '443', '8080', '8443'].includes(u.port)) throw new BladZrodla(zrodlo, 'niedozwolony port', 400);
  const host = u.hostname.replace(/^\[|\]$/g, '');
  const adresy = isIP(host)
    ? [host]
    : (
        await lookup(host, { all: true }).catch(() => {
          throw new BladZrodla(zrodlo, `nie ma takiego serwera: ${host}`, 404);
        })
      ).map((x) => x.address);
  if (!adresy.length || adresy.some(adresPrywatny))
    throw new BladZrodla(zrodlo, 'adres nie prowadzi do publicznego internetu', 403);
  return u;
}

const MAKS = 40 * 1024 * 1024;

export async function pobierzPubliczny(
  url: string,
  zrodlo = 'Uchwała',
): Promise<{ dane: Buffer; typ: string; url: string }> {
  let adres = await sprawdzAdres(url, zrodlo);
  for (let i = 0; i < 6; i++) {
    const r = await fetch(adres, {
      redirect: 'manual',
      headers: { 'user-agent': KONFIG.userAgent, accept: 'application/pdf,text/html;q=0.9,*/*;q=0.5' },
      signal: AbortSignal.timeout(30_000),
    }).catch((e: Error) => {
      throw new BladZrodla(
        zrodlo,
        e.name === 'TimeoutError' ? 'serwer nie odpowiedział w 30 s' : 'nie udało się połączyć z serwerem',
      );
    });
    const dokad = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && dokad) {
      await r.body?.cancel();
      adres = await sprawdzAdres(new URL(dokad, adres).href, zrodlo);
      continue;
    }
    if (r.status === 429)
      throw new BladZrodla(zrodlo, 'serwer urzędu ogranicza liczbę zapytań. Spróbuj za kilka minut', 429);
    if (!r.ok) throw new BladZrodla(zrodlo, `serwer odpowiedział kodem ${r.status}`, r.status);
    const czesci: Uint8Array[] = [];
    let razem = 0;
    for await (const c of r.body ?? []) {
      razem += c.length;
      if (razem > MAKS) throw new BladZrodla(zrodlo, 'plik ma ponad 40 MB', 413);
      czesci.push(c);
    }
    return { dane: Buffer.concat(czesci), typ: r.headers.get('content-type') ?? '', url: adres.href };
  }
  throw new BladZrodla(zrodlo, 'zbyt wiele przekierowań', 508);
}
