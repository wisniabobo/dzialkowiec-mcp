import { X509Certificate } from 'node:crypto';
import { get } from 'node:https';
import { Readable } from 'node:stream';
import { connect, rootCertificates } from 'node:tls';

/**
 * Część urzędów (choćby dziennik urzędowy Małopolski) nie wysyła certyfikatu pośredniego. Przeglądarki dociągają go
 * same spod adresu zapisanego w certyfikacie strony. Robimy to samo i sprawdzamy podpisy aż do zaufanego korzenia,
 * więc połączenie jest tak samo pewne jak w przeglądarce.
 */
const korzenie = (() => {
  let lista: X509Certificate[] | undefined;
  return () => {
    lista ??= rootCertificates.map((pem) => new X509Certificate(pem));
    return lista;
  };
})();

const podpisal = (nizszy: X509Certificate, wyzszy: X509Certificate): boolean =>
  nizszy.checkIssued(wyzszy) && nizszy.verify(wyzszy.publicKey);

const certyfikatStrony = (host: string): Promise<X509Certificate | null> =>
  new Promise((gotowe) => {
    // Bez weryfikacji czytamy tylko sam certyfikat; żadne dane tędy nie idą.
    const s = connect({ host, port: 443, servername: host, rejectUnauthorized: false, timeout: 6000 }, () => {
      gotowe(s.getPeerX509Certificate() ?? null);
      s.destroy();
    });
    s.on('error', () => gotowe(null));
    s.on('timeout', () => {
      gotowe(null);
      s.destroy();
    });
  });

const MAKS_OGNIW = 3;
const znane = new Map<string, string[] | null>();

/** Brakujące certyfikaty pośrednie (PEM) albo null, gdy łańcucha nie da się doprowadzić do zaufanego korzenia. */
export async function brakujaceOgniwa(host: string, sprawdz: (url: string) => Promise<URL>): Promise<string[] | null> {
  const bylo = znane.get(host);
  if (bylo !== undefined) return bylo;
  const wynik = await zbudujLancuch(host, sprawdz).catch(() => null);
  if (znane.size > 200) znane.clear();
  znane.set(host, wynik);
  return wynik;
}

async function zbudujLancuch(host: string, sprawdz: (url: string) => Promise<URL>): Promise<string[] | null> {
  let biezacy = await certyfikatStrony(host);
  const ogniwa: string[] = [];
  for (let i = 0; biezacy && i <= MAKS_OGNIW; i++) {
    const nizszy: X509Certificate = biezacy;
    if (korzenie().some((k) => podpisal(nizszy, k))) return ogniwa;
    const adres = nizszy.infoAccess?.match(/CA Issuers - URI:(https?:\S+)/)?.[1];
    if (!adres) return null;
    const r = await fetch(await sprawdz(adres), { redirect: 'error', signal: AbortSignal.timeout(6000) });
    const dane = Buffer.from(await r.arrayBuffer());
    if (!r.ok || dane.length > 50_000) return null;
    const wyzszy = new X509Certificate(dane);
    if (!wyzszy.ca || !podpisal(nizszy, wyzszy)) return null;
    ogniwa.push(wyzszy.toString());
    biezacy = wyzszy;
  }
  return null;
}

/** Pobranie z dołożonymi ogniwami. Nazwę hosta, daty i podpisy Node sprawdza tak jak zawsze. */
export const pobierzZOgniwami = (
  u: URL,
  ogniwa: string[],
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<Response> =>
  new Promise((gotowe, blad) => {
    const z = get(u, { ca: [...rootCertificates, ...ogniwa], headers, signal }, (r) => {
      const naglowki = new Headers();
      for (const [k, v] of Object.entries(r.headers)) if (v !== undefined) naglowki.set(k, String(v));
      const status = r.statusCode ?? 502;
      const bezTresci = status === 204 || status === 304;
      if (bezTresci) r.resume();
      gotowe(new Response(bezTresci ? null : (Readable.toWeb(r) as ReadableStream), { status, headers: naglowki }));
    });
    z.on('error', blad);
  });
