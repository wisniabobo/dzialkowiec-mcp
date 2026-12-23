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
}

/** „A, c” → ['A', 'C']. */
const litery = (s?: string): string[] | undefined => s?.toUpperCase().match(/[A-Z]{1,2}/g) ?? undefined;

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
  },
  drogaOdBoku: litery(p.droga_od_boku),
});
