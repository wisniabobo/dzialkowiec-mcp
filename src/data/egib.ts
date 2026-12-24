import type { Sasiedztwo } from '../geo/dzialka.js';
import type { Punkt } from '../geo/geometria.js';
import { GODZINA } from './http.js';
import { tabelaHtml, zapytajPunkt } from './ogc.js';

const BAZA = 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaEwidencjiGruntow';

/** § 14 rozporządzenia o ewidencji gruntów i budynków (Dz.U. 2024 poz. 219). */
const GRUPY: Record<string, string> = {
  '1': 'Skarb Państwa',
  '2': 'Skarb Państwa, użytkowanie wieczyste',
  '3': 'spółka lub osoba prawna Skarbu Państwa',
  '4': 'gmina',
  '5': 'gmina, użytkowanie wieczyste',
  '6': 'samorządowa osoba prawna',
  '7': 'osoby fizyczne',
  '8': 'spółdzielnia',
  '9': 'kościół lub związek wyznaniowy',
  '10': 'wspólnota gruntowa',
  '11': 'powiat',
  '12': 'powiat, użytkowanie wieczyste',
  '13': 'województwo',
  '14': 'województwo, użytkowanie wieczyste',
  '15': 'inny podmiot, na przykład spółka',
};

export const UZYTKI: Record<string, string> = {
  R: 'grunty orne',
  Ł: 'łąki trwałe',
  Ps: 'pastwiska trwałe',
  S: 'sady',
  Br: 'grunty rolne zabudowane',
  Lzr: 'zadrzewienia na użytkach rolnych',
  Wsr: 'stawy',
  W: 'rowy',
  N: 'nieużytki',
  Ls: 'lasy',
  Lz: 'zadrzewienia',
  B: 'tereny mieszkaniowe',
  Ba: 'tereny przemysłowe',
  Bi: 'inne tereny zabudowane',
  Bp: 'zurbanizowane tereny niezabudowane',
  Bz: 'tereny rekreacyjne',
  K: 'użytki kopalne',
  dr: 'droga',
  Tk: 'tereny kolejowe',
  Ti: 'inne tereny komunikacyjne',
  Tp: 'grunty pod budowę dróg lub kolei',
  Wm: 'morskie wody wewnętrzne',
  Wp: 'wody płynące',
  Ws: 'wody stojące',
  Tr: 'tereny różne',
};

export interface Ewidencja {
  id: string;
  /** Powierzchnia w ewidencji [m²]; bywa inna niż z geometrii. */
  powierzchnia?: number;
  wlasnosc?: string;
  /** Oznaczenia konturów, np. „RIIIb”, „B”, „dr”. */
  uzytki: string[];
}

export async function ewidencjaWPunkcie(p: Punkt): Promise<Ewidencja | null> {
  const t = await zapytajPunkt(BAZA, 'dzialki,uzytki,kontury', p, 'text/html', {
    zrodlo: 'Ewidencja gruntów (GUGiK)',
    waznosc: 24 * GODZINA,
  });
  const rekordy = tabelaHtml(t).filter((r) => r['Identyfikator działki']);
  const r = rekordy[0];
  if (!r) return null;
  const ha = Number((r['Pole pow. w ewidencji gruntów (ha)'] ?? '').replace(',', '.'));
  const uzytki = rekordy
    .flatMap((k) => [k['Oznaczenie konturu'], k['Oznaczenie użytku']])
    .flatMap((s) => (s ?? '').split(/[\s,;/]+/))
    .filter(Boolean);
  // Jedne powiaty podają sam numer grupy, inne numer z opisem.
  const grupa = (r['Grupa rejestrowa'] ?? '').match(/\d+/)?.[0];
  return {
    id: r['Identyfikator działki'] as string,
    powierzchnia: ha > 0 ? Math.round(ha * 10_000) : undefined,
    wlasnosc: grupa ? (GRUPY[grupa] ?? `grupa rejestrowa ${grupa}`) : undefined,
    uzytki: [...new Set(uzytki)],
  };
}

/** Rozkłada oznaczenie konturu na użytek i klasę bonitacyjną: „RIIIb” → R, IIIb. */
export function rozlozUzytek(s: string): { uzytek: string; klasa?: string } {
  const m = s.match(/^([A-ZŁ][a-zł]*?|dr)-?((?:I{1,3}|IV|VI?)(?:[ab]|z)?)?$/);
  if (!m) return { uzytek: s };
  return { uzytek: m[1] as string, klasa: m[2] };
}

export function sasiedztwoZUzytku(uzytki: string[]): Sasiedztwo {
  const kody = uzytki.map((u) => rozlozUzytek(u).uzytek);
  const ma = (...k: string[]) => kody.some((x) => k.includes(x));
  if (ma('dr', 'Tp')) return 'droga';
  if (ma('Tk')) return 'kolej';
  if (ma('Ls')) return 'las';
  if (ma('Wp', 'Ws', 'Wm')) return 'woda';
  if (ma('B', 'Ba', 'Bi', 'Br')) return 'zabudowana';
  return kody.length ? 'niezabudowana' : 'nieznane';
}
