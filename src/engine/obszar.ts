import type { Bok, Dzialka } from '../geo/dzialka.js';
import { type Obszar, odsun, otoczLinie, pole, roznica, suma } from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import type { Otoczenie } from './typy.js';

export interface WarunkiObszaru {
  kondygnacje: number;
  wielorodzinny: boolean;
  liniaZabudowy?: number;
  /** Ściana bez okien może stać metr bliżej granicy (§ 11 ust. 1 i 2). */
  slepa?: boolean;
  /** Bez linii zabudowy w planie budynek może stać przy samej granicy z drogą (§ 11 ust. 7). */
  przyDrodze?: boolean;
}

/** Odsunięcie od drogi, gdy plan nie podaje linii zabudowy: ostrożne założenie projektowe [m]. */
export const DOMYSLNA_LINIA_ZABUDOWY = 5;

/** Ile metrów i dlaczego trzeba odsunąć ścianę z oknami od danego boku działki. */
export function odsuniecie(b: Bok, w: WarunkiObszaru): { metry: number; powod: string } {
  const zwykle = WT.odlegloscOdGranicy({ ...w, okna: !w.slepa });
  switch (b.sasiedztwo) {
    case 'droga':
      return w.liniaZabudowy !== undefined
        ? { metry: w.liniaZabudowy, powod: 'linia zabudowy z planu' }
        : w.przyDrodze
          ? { metry: 0.5, powod: WT.PODSTAWY.granicaDroga }
          : { metry: DOMYSLNA_LINIA_ZABUDOWY, powod: 'założenie: brak linii zabudowy w danych' };
    case 'las':
      return { metry: WT.POZAR.odLasu, powod: WT.PODSTAWY.las };
    case 'kolej':
      return { metry: 10, powod: 'u.t.k. art. 53 ust. 2' };
    default:
      return { metry: zwykle, powod: WT.PODSTAWY.granica };
  }
}

/** Miejsce, w którym może stanąć budynek z oknami na wszystkie strony. */
export function obszarZabudowy(d: Dzialka, w: WarunkiObszaru, o: Otoczenie): Obszar {
  const wykluczone: Obszar = [];
  for (const b of d.boki) wykluczone.push(...otoczLinie(b.punkty, odsuniecie(b, w).metry));
  // Odległość pożarowa od budynków na sąsiednich działkach. Własnych do rozbiórki nie uwzględniamy.
  for (const s of o.budynki) wykluczone.push(...odsun(s.rzut, WT.POZAR.miedzyBudynkami, false));
  for (const r of o.drogi) wykluczone.push(...otoczLinie(r.linia, r.bufor));
  const wynik = roznica(d.obrys, suma(wykluczone));
  return wynik.filter((r) => pole([r]) > 1);
}
