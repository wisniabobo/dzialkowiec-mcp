import { type Obszar, odsun, pole } from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import type { Powierzchnie, Zabudowa } from './typy.js';

/**
 * Model powierzchni liczony z geometrii rzutu, bez jednego „magicznego” wskaźnika.
 * PUM = powierzchnia całkowita minus ściany zewnętrzne, komunikacja, pomieszczenia
 * pomocnicze oraz ściany wewnętrzne i szachty.
 */
export const MODEL = {
  /** Grubość ściany zewnętrznej z ociepleniem [m]. */
  scianaZewnetrzna: 0.45,
  /** Jedna klatka na tyle metrów długości budynku. */
  metryNaKlatke: 18,
  /** Klatka, winda i hol na kondygnacji [m²]. */
  trzonZWinda: 30,
  trzonBezWindy: 19,
  trzonWysoki: 42,
  /** Wejście i wiatrołap na parterze, na klatkę [m²]. */
  wejscie: 10,
  /** Pomieszczenia techniczne: udział powierzchni całkowitej i minimum [m²]. */
  techniczneUdzial: 0.015,
  techniczneMin: 12,
  /** Ściany międzylokalowe, działowe i szachty jako udział powierzchni netto. */
  przegrody: 0.09,
  /** Schody wewnętrzne w domu, na kondygnację [m²]. */
  schodyDomu: 4.5,
  przegrodyDomu: 0.07,
} as const;

const PUSTE: Powierzchnie = {
  zabudowy: 0,
  calkowita: 0,
  scianyZewnetrzne: 0,
  komunikacja: 0,
  pomocnicze: 0,
  przegrody: 0,
  uslugi: 0,
  pum: 0,
};

export interface DaneBryly {
  /** Powierzchnia rzutu po obrysie [m²]. */
  rzut: number;
  /** Powierzchnia po odjęciu ścian zewnętrznych [m²]. */
  netto: number;
  dlugosc: number;
  kondygnacje: number;
  lokale?: number;
}

export function daneBryly(rzut: Obszar, glebokosc: number, kondygnacje: number, lokale?: number): DaneBryly {
  const p = pole(rzut);
  return { rzut: p, netto: pole(odsun(rzut, -MODEL.scianaZewnetrzna)), dlugosc: p / glebokosc, kondygnacje, lokale };
}

export interface OpcjePum {
  zabudowa: Zabudowa;
  /** Kondygnacja podziemna przejmuje rowerownię i pomieszczenia techniczne. */
  podziemie: boolean;
  parterUslugowy: boolean;
}

export function powierzchnieBryly(b: DaneBryly, o: OpcjePum): Powierzchnie {
  return o.zabudowa === 'wielorodzinna' ? blok(b, o) : domy(b);
}

function blok(b: DaneBryly, o: OpcjePum): Powierzchnie {
  const n = b.kondygnacje;
  const calkowita = b.rzut * n;
  const klatki = Math.max(1, Math.round(b.dlugosc / MODEL.metryNaKlatke));
  const trzon = n > 9 ? MODEL.trzonWysoki : WT.czyWinda(n) ? MODEL.trzonZWinda : MODEL.trzonBezWindy;
  const komunikacja = klatki * (trzon * n + MODEL.wejscie);
  const pomocnicze = o.podziemie
    ? 0
    : WT.ROWEROWNIA + Math.max(MODEL.techniczneMin, MODEL.techniczneUdzial * calkowita);
  const parterNetto = Math.max(0, b.netto - klatki * (trzon + MODEL.wejscie) - pomocnicze);
  const pietraNetto = Math.max(0, b.netto - klatki * trzon) * (n - 1);
  const uslugi = o.parterUslugowy ? parterNetto * (1 - MODEL.przegrody) : 0;
  const mieszkalneNetto = pietraNetto + (o.parterUslugowy ? 0 : parterNetto);
  const pum = mieszkalneNetto * (1 - MODEL.przegrody);
  return {
    zabudowy: b.rzut,
    calkowita,
    scianyZewnetrzne: (b.rzut - b.netto) * n,
    komunikacja,
    pomocnicze,
    przegrody: (mieszkalneNetto + (o.parterUslugowy ? parterNetto : 0)) * MODEL.przegrody,
    uslugi,
    pum,
  };
}

function domy(b: DaneBryly): Powierzchnie {
  const n = b.kondygnacje;
  const lokale = b.lokale ?? 1;
  const schody = n > 1 ? lokale * MODEL.schodyDomu * n : 0;
  const netto = Math.max(0, b.netto * n - schody);
  return {
    zabudowy: b.rzut,
    calkowita: b.rzut * n,
    scianyZewnetrzne: (b.rzut - b.netto) * n,
    komunikacja: schody,
    pomocnicze: 0,
    przegrody: netto * MODEL.przegrodyDomu,
    uslugi: 0,
    pum: netto * (1 - MODEL.przegrodyDomu),
  };
}

export function zsumuj(lista: Powierzchnie[]): Powierzchnie {
  const s = { ...PUSTE };
  for (const p of lista) for (const k of Object.keys(s) as (keyof Powierzchnie)[]) s[k] += p[k];
  return s;
}
