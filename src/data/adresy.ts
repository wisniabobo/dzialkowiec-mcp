import type { Punkt } from '../geo/geometria.js';
import { adres, BladZrodla, GODZINA, json } from './http.js';

export interface TrafienieAdresu {
  opis: string;
  punkt: Punkt;
}

interface OdpowiedzUug {
  results?: Record<
    string,
    { city?: string; street?: string; number?: string; code?: string; x?: string; y?: string }
  > | null;
}

/**
 * Geokoder rozumie tylko „Miejscowość, Ulica 12”. Ludzie piszą „ul. Długa 5, Kraków”, „30-001 Kraków, Długa 5/7”
 * albo „Kraków Długa 5”, więc układamy z tego kolejne próby, od najbliższej oryginałowi.
 */
export function wariantyAdresu(q: string): string[] {
  const s = q
    .replace(/\b\d{2}-\d{3}\b/g, ' ')
    .replace(/(?<!\p{L})(?:ul|ulica)\.?(?=\s)/giu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s+,/g, ',')
    .replace(/^[\s,]+|[\s,]+$/g, '');
  const NUMER = '\\d+\\s?[A-Za-z]?(?:/\\d+\\s?[A-Za-z]?)?';
  const wynik = [s];
  const odwrotnie = new RegExp(`^(.*\\p{L}.*? ${NUMER}),? (\\p{L}[^\\d,]*)$`, 'u').exec(s);
  if (odwrotnie) wynik.push(`${odwrotnie[2]}, ${odwrotnie[1]}`);
  if (!s.includes(',')) {
    const slowa = s.split(' ');
    for (let i = 1; i <= Math.min(3, slowa.length - 2); i++)
      wynik.push(`${slowa.slice(0, i).join(' ')}, ${slowa.slice(i).join(' ')}`);
  }
  // „5/7” bywa numerem domu, a bywa domem i mieszkaniem: najpierw całość, potem sam dom.
  const bezMieszkania = wynik.map((w) => w.replace(/(\d+\s?[A-Za-z]?)\/\d+\s?[A-Za-z]?$/, '$1'));
  return [...new Set([...wynik, ...bezMieszkania])];
}

const uprosc = (s: string): string => s.toLowerCase().replaceAll('ł', 'l').normalize('NFD').replace(/\p{M}/gu, '');
/**
 * Geokoder podstawia najbliższą znaną ulicę: na „Kościuszki 12” odpowiada „Kościelna 12”. Ostatnie słowo nazwy,
 * czyli zwykle nazwisko, musi się zgadzać, inaczej użytkownik sprawdziłby cudzą działkę.
 */
export function taSamaUlica(zapytanie: string, znaleziono: string): boolean {
  const slowa = uprosc(zapytanie)
    .replace(/\d+\s?[a-z]?(?:\/\d+\s?[a-z]?)?\s*$/, '')
    .split(/[^\p{L}]+/u)
    .filter((s) => s.length > 2);
  const ostatnie = slowa.at(-1);
  return (
    !ostatnie ||
    uprosc(znaleziono)
      .split(/[^\p{L}]+/u)
      .includes(ostatnie)
  );
}

/** Pierwszy wariant adresu, który zna geokoder GUGiK. */
export async function znajdzAdres(zapytanie: string): Promise<TrafienieAdresu[]> {
  let blad: BladZrodla | undefined;
  let odpowiedzial = false;
  for (const w of wariantyAdresu(zapytanie).slice(0, 7))
    try {
      const r = (await punktyAdresu(w)).filter((x) => taSamaUlica(w, x.opis));
      if (r.length) return r;
      odpowiedzial = true;
    } catch (e) {
      // Na niektóre zapisy geokoder odpowiada błędem zamiast pustą listą. To nie powód, żeby porzucić pozostałe.
      if (!(e instanceof BladZrodla)) throw e;
      blad = e;
    }
  if (blad && !odpowiedzial) throw blad;
  return [];
}

/** „Miejscowość, Ulica 12” → punkty adresowe w EPSG:2180, najlepszy pierwszy. */
async function punktyAdresu(zapytanie: string): Promise<TrafienieAdresu[]> {
  const o = await json<OdpowiedzUug>(
    adres('https://services.gugik.gov.pl/uug/', { request: 'GetAddress', address: zapytanie }),
    {
      zrodlo: 'Geokoder GUGiK',
      waznosc: 24 * GODZINA,
    },
  );
  return Object.values(o.results ?? {})
    .filter((r) => r.x && r.y)
    .map((r) => ({
      opis: [r.city, [r.street, r.number].filter(Boolean).join(' '), r.code].filter(Boolean).join(', '),
      punkt: { x: Number(r.x), y: Number(r.y) },
    }));
}
