import type { Bok, Dzialka } from '../geo/dzialka.js';
import { type Obszar, odsun, otoczLinie, type Punkt, pole, roznica, suma } from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import type { ScianaWGranicy } from './plomba.js';
import { liniaPrzyBoku } from './strefa.js';
import type { Otoczenie } from './typy.js';

export interface WarunkiObszaru {
  kondygnacje: number;
  wielorodzinny: boolean;
  liniaZabudowy?: number;
  /** Pas przed liniami zabudowy z rysunku planu: tam budynek stanąć nie może. */
  przedLinia?: Obszar;
  /** Boki, przy których plan dopuszcza ścianę bez okien w samej granicy. */
  wGranicy?: string[];
  /**
   * Ściana bez okien może stać metr bliżej granicy (§ 11 ust. 1 i 2), a gdzie plan pozwala, w samej granicy.
   * `os` to kierunek budynku [rad]: bez okien są tylko jego szczyty, więc ulga dotyczy boków, na które patrzą.
   */
  slepa?: true | { os: number };
  /** Bez linii zabudowy w planie budynek może stać przy samej granicy z drogą (§ 11 ust. 7). */
  przyDrodze?: boolean;
  /**
   * Kierunek długiej osi wąskiej działki pod dom [rad]. Gdy nie mieści się na niej kwadrat 16 × 16 m,
   * ściany bez okien wolno stawiać 1,5 m od granicy (§ 11 ust. 3 pkt 3 lit. a).
   */
  waska?: number;
  /** Ściany sąsiadów stojące w granicy i te z nich, do których budynek ma przylegać. */
  sciany?: ScianaWGranicy[];
  przylega?: ScianaWGranicy[];
  /** Ile metrów od budynków na sąsiednich działkach; domyślnie 8 m (§ 283). */
  odBudynkow?: { mieszkalne: number; inne: number };
}

/** Odległość ściany bez okien od bocznej granicy wąskiej działki [m]. */
export const WASKA_ODLEGLOSC = 1.5;

const rownolegly = (b: Bok, kat: number): boolean => {
  const a = b.punkty[0] as Punkt;
  const k = b.punkty.at(-1) as Punkt;
  const r = Math.atan2(k.y - a.y, k.x - a.x) - kat;
  return Math.abs(Math.sin(r)) < 0.34;
};

/** Czy długa ściana budynku o osi `os` jest zwrócona do tego boku (na choćby jednym odcinku kąt poniżej 45°). */
const wzdluzOsi = (b: Bok, os: number): boolean =>
  b.punkty.slice(1).some((k, i) => {
    const p = b.punkty[i] as Punkt;
    const L = Math.hypot(k.x - p.x, k.y - p.y);
    return L > 0.5 && Math.abs((k.x - p.x) * Math.cos(os) + (k.y - p.y) * Math.sin(os)) / L > Math.SQRT1_2;
  });

/** Odsunięcie od drogi, gdy plan nie podaje linii zabudowy: ostrożne założenie projektowe [m]. */
export const DOMYSLNA_LINIA_ZABUDOWY = 5;

/** Ile metrów i dlaczego trzeba odsunąć ścianę z oknami od danego boku działki. */
export function odsuniecie(b: Bok, w: WarunkiObszaru): { metry: number; powod: string } {
  if (w.przylega?.some((p) => p.bok === b.id)) return { metry: 0, powod: WT.PODSTAWY.przySasiedzie };
  const slepa = w.slepa === true || (w.slepa !== undefined && !wzdluzOsi(b, w.slepa.os));
  if (slepa && w.wGranicy?.includes(b.id)) return { metry: 0, powod: WT.PODSTAWY.wGranicy };
  const zwykle = WT.odlegloscOdGranicy({ ...w, okna: !slepa });
  const zRysunku = w.przedLinia && liniaPrzyBoku(b, w.przedLinia);
  if (zRysunku !== undefined && zRysunku > (w.liniaZabudowy ?? 0) - 0.05)
    return { metry: zRysunku, powod: 'linia zabudowy z rysunku planu' };
  switch (b.sasiedztwo) {
    case 'teren':
      return { metry: 0, powod: 'linia rozgraniczająca tereny planu, ta sama działka' };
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
      return w.waska !== undefined && rownolegly(b, w.waska)
        ? { metry: WASKA_ODLEGLOSC, powod: WT.PODSTAWY.waskaDzialka }
        : { metry: zwykle, powod: WT.PODSTAWY.granica };
  }
}

/** Miejsce, w którym może stanąć budynek z oknami na wszystkie strony. */
export function obszarZabudowy(d: Dzialka, w: WarunkiObszaru, o: Otoczenie): Obszar {
  const wykluczone: Obszar = [];
  for (const b of d.boki) wykluczone.push(...otoczLinie(b.punkty, odsuniecie(b, w).metry));
  // Odległość pożarowa od budynków na sąsiednich działkach. Własnych do rozbiórki nie uwzględniamy.
  const od = w.odBudynkow ?? { mieszkalne: WT.POZAR.miedzyBudynkami, inne: WT.POZAR.miedzyBudynkami };
  for (const s of o.budynki) {
    if (w.przylega?.some((p) => p.sasiad === s)) continue;
    const m = s.mieszkalny ? od.mieszkalne : od.inne;
    const wGranicy = !w.odBudynkow && w.sciany?.some((p) => p.sasiad === s);
    wykluczone.push(...odsun(s.rzut, wGranicy ? WT.POZAR.odStojacegoWGranicy : m, false));
  }
  for (const r of o.drogi) wykluczone.push(...otoczLinie(r.linia, r.bufor));
  wykluczone.push(...(w.przedLinia ?? []));
  const wynik = roznica(d.obrys, suma(wykluczone));
  return wynik.filter((r) => pole([r]) > 1);
}
