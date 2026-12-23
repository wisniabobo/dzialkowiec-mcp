import type { Punkt } from '../geo/geometria.js';
import { adres, GODZINA, json } from './http.js';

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

/** Geokoder GUGiK: „Miejscowość, Ulica 12” → punkt adresowy w EPSG:2180. */
export async function znajdzAdres(zapytanie: string): Promise<TrafienieAdresu[]> {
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
