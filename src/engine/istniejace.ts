import type { Dzialka } from '../geo/dzialka.js';
import { type Obszar, obwod, pole, przeciecie } from '../geo/geometria.js';
import { daneBryly, powierzchnieBryly } from './pum.js';
import type { BudynekIstniejacy, Ustalenia } from './typy.js';

/** Co zrobić z tym, co już stoi. Bez decyzji: blok, szkoła, zabytek i cudzy budynek zostają, reszta do rozbiórki. */
export type LosBudynkow = 'zostaja' | 'rozbiorka';

export interface StojacyBudynek {
  opis: string;
  id?: string;
  /** Powierzchnia zabudowy na badanym terenie [m²]. */
  zabudowa: number;
  kondygnacje?: number;
  podziemne?: number;
  /** Powierzchnia całkowita nadziemna na badanym terenie [m²]; bez wartości, gdy nie znamy kondygnacji. */
  calkowita?: number;
  /** Szacowana powierzchnia mieszkań [m²]. */
  uzytkowa?: number;
  zabytek?: boolean;
  /** Stoi częściowo na cudzej działce. */
  czesciowo?: boolean;
  zostaje: boolean;
  mieszkalny: boolean;
  rzut: Obszar;
  wysokosc: number;
}

export interface StanIstniejacy {
  budynki: StojacyBudynek[];
  /** Razem na badanym terenie [m²]. */
  zabudowa: number;
  calkowita: number;
  uzytkowa: number;
  /** Nie znamy kondygnacji każdego budynku, więc powierzchnia całkowita jest zaniżona. */
  niepelne: boolean;
  /** Ile zabierają z limitów budynki, które zostają [m²]; `domy` to te, w których się mieszka. */
  zostaje: { zabudowa: number; calkowita: number; domy: number };
  /** Drugi scenariusz: rozbiórka tego, co zostaje, albo dobudowa obok tego, co miało zniknąć. */
  drugi?: { los: LosBudynkow; uzytkowa: number; mieszkania: number; kondygnacje: number };
  nadbudowa?: Nadbudowa;
}

/** Ile pięter plan pozwala jeszcze dołożyć na największym budynku, który zostaje. */
export interface Nadbudowa {
  stoi: number;
  dodatkowe: number;
  /** Powierzchnia całkowita dołożonych pięter [m²]. */
  calkowita: number;
  /** Zapis planu, który zatrzymuje dalszą nadbudowę. */
  ogranicza: string;
}

export const zostajeDomyslnie = (b: BudynekIstniejacy): boolean =>
  !!b.zabytek ||
  !!b.wielorodzinny ||
  b.naTerenie < 0.5 * b.powierzchnia ||
  b.rodzaj === 'oświata' ||
  b.rodzaj === 'zdrowie';

/** Od takiej powierzchni rozbiórka jest decyzją, a nie formalnością, więc liczymy też wariant bez niej [m²]. */
const DUZY = 400;
/** Który scenariusz pokazać obok głównego; bez wartości, gdy na działce stoi tylko drobna zabudowa. */
export const drugiScenariusz = (s: StanIstniejacy): LosBudynkow | undefined =>
  s.budynki.some((b) => b.zostaje) ? 'rozbiorka' : s.calkowita >= DUZY || s.zabudowa >= DUZY ? 'zostaja' : undefined;

/** Piętro w nadbudowie razem ze stropem [m]. */
const PIETRO = 3;
/** Nadbudowa wobec limitów planu. Bez wartości, gdy nie znamy pięter albo plan nie ogranicza wysokości. */
export function ocenNadbudowe(s: StanIstniejacy, u: Ustalenia, powierzchniaDzialki: number): Nadbudowa | undefined {
  const [b] = s.budynki
    .filter((x) => x.zostaje && !x.czesciowo && x.kondygnacje !== undefined && x.zabudowa >= 80)
    .sort((p, q) => q.zabudowa - p.zabudowa);
  if (!b?.kondygnacje || (u.kondygnacje === undefined && u.wysokosc === undefined)) return undefined;
  const mozliwosci: [number, string][] = [
    [(u.kondygnacje ?? Infinity) - b.kondygnacje, `${u.kondygnacje} kond.`],
    [((u.wysokosc ?? Infinity) - b.wysokosc) / PIETRO, `wysokość ${u.wysokosc} m`],
    [
      ((u.intensywnosc ?? Infinity) * powierzchniaDzialki - s.zostaje.calkowita) / b.zabudowa,
      `intensywność ${u.intensywnosc}`,
    ],
  ];
  const [ile, ogranicza] = mozliwosci.reduce((a, x) => (x[0] < a[0] ? x : a));
  const dodatkowe = Math.max(0, Math.floor(ile + 0.05));
  return { stoi: b.kondygnacje, dodatkowe, calkowita: dodatkowe * b.zabudowa, ogranicza };
}

/** Szerokość budynku: krótszy bok prostokąta o tym samym polu i obwodzie. */
export const trakt = (o: Obszar): number => {
  const [p, L] = [pole(o), o.reduce((s, r) => s + obwod(r), 0)];
  const d = L * L - 16 * p;
  return d > 0 ? (L - Math.sqrt(d)) / 4 : Math.sqrt(p);
};

function opisz(b: BudynekIstniejacy, d: Dzialka, los: LosBudynkow | undefined): StojacyBudynek {
  // Przy działce podzielonej między tereny liczy się tylko to, co stoi w badanej części.
  const zabudowa = pole(przeciecie(b.rzut, d.obrys));
  const udzial = b.powierzchnia ? Math.min(1, zabudowa / pole(b.rzut)) : 1;
  const n = b.kondygnacje;
  const mieszkalny = b.rodzaj === 'mieszkalny';
  return {
    opis: b.opis,
    id: b.id,
    zabudowa,
    kondygnacje: n,
    podziemne: b.podziemne,
    calkowita: n === undefined ? undefined : zabudowa * n,
    uzytkowa:
      n !== undefined && mieszkalny
        ? powierzchnieBryly(daneBryly(b.rzut, trakt(b.rzut), n, { lokale: 1 }), {
            zabudowa: b.wielorodzinny ? 'wielorodzinna' : 'jednorodzinna',
            podziemie: !!b.podziemne,
            parterUslugowy: false,
          }).pum * udzial
        : undefined,
    zabytek: b.zabytek,
    czesciowo: b.naTerenie < 0.97 * b.powierzchnia || undefined,
    zostaje: los ? los === 'zostaja' : zostajeDomyslnie(b),
    mieszkalny,
    rzut: b.rzut,
    wysokosc: b.wysokosc,
  };
}

/** Stan zastany: ile zabudowy już jest na terenie i ile z niej zostaje. Null, gdy nic nie stoi. */
export function ocenIstniejace(
  budynki: BudynekIstniejacy[] | undefined,
  d: Dzialka,
  los?: LosBudynkow,
): StanIstniejacy | null {
  const stoi = (budynki ?? []).map((b) => opisz(b, d, los)).filter((b) => b.zabudowa > 4);
  if (!stoi.length) return null;
  const razem = (f: (b: StojacyBudynek) => number | undefined, l = stoi) => l.reduce((s, b) => s + (f(b) ?? 0), 0);
  const zostaja = stoi.filter((b) => b.zostaje);
  return {
    budynki: stoi,
    zabudowa: razem((b) => b.zabudowa),
    calkowita: razem((b) => b.calkowita),
    uzytkowa: razem((b) => b.uzytkowa),
    niepelne: stoi.some((b) => b.kondygnacje === undefined),
    zostaje: {
      zabudowa: razem((b) => b.zabudowa, zostaja),
      // Bez danych o piętrach przyjmujemy jedną kondygnację: mniej na pewno nie ma.
      calkowita: razem((b) => b.calkowita ?? b.zabudowa, zostaja),
      domy: zostaja.filter((b) => b.mieszkalny).length,
    },
  };
}
