import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { KONFIG } from '../config.js';
import { brakujaceOgniwa, pobierzZOgniwami } from './certyfikaty.js';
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

/** Uchwała z rysunkiem potrafi mieć 50 MB. Publiczny serwer ma niższy limit z konfiguracji. */
const MAKS = KONFIG.maksPlikMb * 1024 * 1024;

/** Częste kłopoty stron urzędowych, nazwane po ludzku. Certyfikatów nie omijamy: treść uchwały musi być pewna. */
const POWODY: Record<string, string> = {
  CERT_HAS_EXPIRED: 'certyfikat tej strony wygasł',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'strona ma źle ustawiony certyfikat',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'strona ma źle ustawiony certyfikat',
  SELF_SIGNED_CERT_IN_CHAIN: 'strona ma źle ustawiony certyfikat',
  ERR_TLS_CERT_ALTNAME_INVALID: 'certyfikat tej strony jest wystawiony na inny adres',
};
const powod = (e: Error): string => {
  if (e.name === 'TimeoutError') return 'serwer nie odpowiedział na czas';
  return POWODY[(e.cause as { code?: string } | undefined)?.code ?? ''] ?? 'nie udało się połączyć z serwerem';
};

export async function pobierzPubliczny(
  url: string,
  zrodlo = 'Uchwała',
): Promise<{ dane: Buffer; typ: string; url: string }> {
  const headers = { 'user-agent': KONFIG.userAgent, accept: 'application/pdf,text/html;q=0.9,*/*;q=0.5' };
  // Osobny limit na odpowiedź serwera i na pobranie treści: skany uchwał miewają po 15 MB i idą wolno.
  const zapytaj = async (u: URL, limit: number): Promise<Response> => {
    const przerwij = new AbortController();
    const naOdpowiedz = setTimeout(() => przerwij.abort(new DOMException('', 'TimeoutError')), limit);
    const signal = AbortSignal.any([przerwij.signal, AbortSignal.timeout(180_000)]);
    try {
      return await fetch(u, { redirect: 'manual', headers, signal }).catch(async (e: Error) => {
        if ((e.cause as { code?: string } | undefined)?.code !== 'UNABLE_TO_VERIFY_LEAF_SIGNATURE') throw e;
        const ogniwa = await brakujaceOgniwa(u.hostname, (a) => sprawdzAdres(a, zrodlo));
        if (!ogniwa?.length) throw e;
        return pobierzZOgniwami(u, ogniwa, headers, signal);
      });
    } finally {
      clearTimeout(naOdpowiedz);
    }
  };
  let adres = await sprawdzAdres(url, zrodlo);
  for (let i = 0; i < 6; i++) {
    // Linki w rejestrach są stare: część dzienników urzędowych nie odpowiada już na http, a po https działa.
    const pewny = adres.protocol === 'http:' && !adres.port ? new URL(adres.href.replace(/^http:/, 'https:')) : null;
    const szyfrowana = pewny ? await zapytaj(pewny, 8000).catch(() => null) : null;
    if (szyfrowana && !szyfrowana.ok) await szyfrowana.body?.cancel();
    const r = szyfrowana?.ok
      ? szyfrowana
      : await zapytaj(adres, 30_000).catch((e: Error) => {
          throw new BladZrodla(zrodlo, powod(e));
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
    try {
      for await (const c of r.body ?? []) {
        razem += c.length;
        if (razem > MAKS) throw new BladZrodla(zrodlo, `plik ma ponad ${KONFIG.maksPlikMb} MB`, 413);
        czesci.push(c);
      }
    } catch (e) {
      throw e instanceof BladZrodla ? e : new BladZrodla(zrodlo, powod(e as Error));
    }
    return { dane: Buffer.concat(czesci), typ: r.headers.get('content-type') ?? '', url: adres.href };
  }
  throw new BladZrodla(zrodlo, 'zbyt wiele przekierowań', 508);
}
