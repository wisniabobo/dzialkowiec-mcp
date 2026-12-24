import type { LosBudynkow } from './engine/istniejace.js';
import type { Ustalenia, Zabudowa } from './engine/typy.js';
import type { ParametryChlonnosci } from './licz.js';

/** Parametry w takiej postaci, w jakiej podaje je rozmowa i formularz na stronie: procenty, metry i litery boków. */
export interface Parametry {
  zabudowa: Zabudowa;
  intensywnosc?: number;
  zabudowa_proc?: number;
  zielen_proc?: number;
  wysokosc?: number;
  kondygnacje?: number;
  parking?: number;
  parking_100m2?: number;
  linia_zabudowy?: number;
  srodmiejska?: boolean;
  srednie_mieszkanie?: number;
  ile_domow?: number;
  parkowanie?: 'auto' | 'naziemne' | 'podziemne';
  parter_uslugowy?: boolean;
  min_dzialka?: number;
  droga_od_boku?: string;
  w_granicy?: string;
  /** Teren planu, gdy działka leży w kilku albo urząd nie podaje symbolu. */
  symbol?: string;
  istniejace?: LosBudynkow;
  dach?: 'plaski' | 'stromy' | 'dowolny';
  /** „30-45”, „do 35” albo „40”. */
  kat_dachu?: string;
  okap?: number;
  w_poddaszu?: boolean;
  jeden_dom?: boolean;
  min_front?: number;
  elewacja?: number;
  bez_podziemia?: boolean;
}

/** „A, c” → ['A', 'C']. */
const litery = (s?: string): string[] | undefined => s?.toUpperCase().match(/[A-Z]{1,2}/g) ?? undefined;

/** Zakres kątów dachu z tego, co ktoś wpisał: „30-45”, „30–45°”, „do 35”, „40”. */
export function zakresKatow(s?: string): [number, number] | undefined {
  const v = (s?.match(/\d{1,2}(?:[.,]\d)?/g) ?? []).map((x) => Number(x.replace(',', '.'))).filter((x) => x <= 75);
  const [a, b] = v;
  if (a === undefined) return undefined;
  if (b !== undefined) return a <= b ? [a, b] : [b, a];
  return /do|maks|max/i.test(s ?? '') ? [0, a] : [a, a];
}

export function ustalenia(p: Partial<Parametry>): Ustalenia {
  const u: Ustalenia = {
    intensywnosc: p.intensywnosc,
    zabudowa: p.zabudowa_proc === undefined ? undefined : p.zabudowa_proc / 100,
    zielen: p.zielen_proc === undefined ? undefined : p.zielen_proc / 100,
    wysokosc: p.wysokosc,
    kondygnacje: p.kondygnacje,
    miejscNaMieszkanie: p.parking,
    miejscNa100m2: p.parking_100m2,
    liniaZabudowy: p.linia_zabudowy,
    srodmiejska: p.srodmiejska,
    minDzialka: p.min_dzialka,
    wGranicy: litery(p.w_granicy),
    dach: p.dach ?? (p.w_poddaszu || p.kat_dachu ? 'stromy' : undefined),
    katDachu: zakresKatow(p.kat_dachu),
    okap: p.okap,
    pelneKondygnacje:
      p.w_poddaszu && p.kondygnacje && p.kondygnacje > 1
        ? p.kondygnacje - 1
        : p.w_poddaszu === false && p.kondygnacje
          ? p.kondygnacje
          : undefined,
    jedenDom: p.jeden_dom,
    minFront: p.min_front,
    maksElewacja: p.elewacja,
    bezPodziemia: p.bez_podziemia,
  };
  return Object.fromEntries(Object.entries(u).filter(([, v]) => v !== undefined));
}

/** Czy podano choć jeden limit, od którego zależy wielkość budynku. */
export const saLimity = (u: Ustalenia): boolean =>
  [u.intensywnosc, u.zabudowa, u.wysokosc, u.kondygnacje].some((v) => v !== undefined);

export const naChlonnosc = (p: Parametry, u: Ustalenia = ustalenia(p)): ParametryChlonnosci => ({
  zabudowa: p.zabudowa,
  ustalenia: u,
  zalozenia: {
    parkowanie: p.parkowanie,
    parterUslugowy: p.parter_uslugowy,
    ...(p.srednie_mieszkanie ? { srednieMieszkanie: p.srednie_mieszkanie } : {}),
    ...(p.ile_domow ? { ileDomow: p.ile_domow } : {}),
    ...(p.istniejace ? { istniejace: p.istniejace } : {}),
  },
  drogaOdBoku: litery(p.droga_od_boku),
});

/** Litery symbolu, przy których plan zwykle dopuszcza taką zabudowę. */
const LITERY: Record<Zabudowa, RegExp> = {
  jednorodzinna: /MN(?![BS])|MNW|MR|RM|RZM|ML/,
  blizniacza: /MN(?![WS])|MNB|MR|ML/,
  szeregowa: /MN(?![WB])|MNS/,
  wielorodzinna: /MW/,
  biurowa: /(?<![KZW])U|(?<![A-Z])C(?!P)/,
  handlowa: /(?<![KZW])U|(?<![A-Z])C(?!P)/,
  magazynowa: /(?<![A-Z])P|(?<![A-Z])S(?![A-Z])/,
};
/**
 * Czy symbol terenu zwykle dopuszcza wybraną zabudowę. Bez wartości, gdy symbol o tym nie mówi: teren mieszany (MU, MM)
 * albo skrót, którego nie znamy. Rozstrzyga i tak przeznaczenie w uchwale.
 */
export function pasujeDoSymbolu(symbol: string | undefined, z: Zabudowa): boolean | undefined {
  const s = (symbol ?? '').replace(/[^A-Z]/g, ' ');
  if (LITERY[z].test(s)) return true;
  if (/\bM\b|MU|UM\b|MM/.test(s) && z !== 'magazynowa') return undefined;
  return Object.values(LITERY).some((r) => r.test(s)) ? false : undefined;
}
