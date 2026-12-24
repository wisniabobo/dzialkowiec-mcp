import { type Obszar, obwod, pole } from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import { czyUzytkowa } from './rodzaje.js';
import type { Powierzchnie, Zabudowa } from './typy.js';

/**
 * Model powierzchni liczony z geometrii rzutu, bez jednego „magicznego” wskaźnika.
 * PUM = powierzchnia całkowita minus ściany zewnętrzne, komunikacja, pomieszczenia
 * pomocnicze oraz ściany wewnętrzne i szachty.
 *
 * Parametry dopasowano do prawdziwych polskich bloków: sumę powierzchni lokali z Rejestru Cen
 * Nieruchomości porównano z obrysem i liczbą kondygnacji z BDOT10k (docs/METODA.md, test/kalibracja.test.ts).
 */
export const MODEL = {
  /** Grubość ściany zewnętrznej z ociepleniem [m]. */
  scianaZewnetrzna: 0.43,
  /** Jedna klatka na tyle metrów długości budynku. */
  metryNaKlatke: 18,
  /** Klatka, winda i hol na kondygnacji [m²]. */
  trzonZWinda: 30,
  trzonBezWindy: 19,
  trzonWysoki: 55,
  /** Wejście i wiatrołap na parterze, na klatkę [m²]. */
  wejscie: 7,
  /** Pomieszczenia techniczne: udział powierzchni całkowitej i minimum [m²]. */
  techniczneUdzial: 0.01,
  techniczneMin: 12,
  /** Ściany międzylokalowe, działowe i szachty jako udział powierzchni netto. */
  przegrody: 0.075,
  /** Od tylu kondygnacji ostatnia jest zwykle cofnięta; w danych ma ok. 3/4 powierzchni typowego piętra. */
  cofnietaOd: 7,
  cofniecie: 1.5,
  /** Schody wewnętrzne w domu, na kondygnację [m²]. */
  schodyDomu: 3,
  przegrodyDomu: 0.05,
} as const;

/** Rzut tak oszczędny jak w co czwartym polskim bloku: tylu z próbki ma tyle samo powierzchni lokali lub więcej. */
export const OSZCZEDNY = {
  metryNaKlatke: 20,
  trzonZWinda: 28,
  trzonBezWindy: 18,
  trzonWysoki: 50,
  przegrody: 0.055,
} as const;

/** Zmierzony błąd samego modelu powierzchni na próbce prawdziwych bloków; pilnuje go test/kalibracja.test.ts. */
export const DOKLADNOSC = { budynkow: 3000, typowyBlad: 0.07, dwieTrzecie: 0.12 } as const;
/**
 * Błąd całego wyniku: działka i limity na wejściu, układ i PUM na wyjściu, obok tego, co na niej stoi.
 * Pomiar: npm run porownanie, wszystkie działki w nauka/porownanie.csv.
 */
export const DOKLADNOSC_CALOSCI = { dzialek: 163, typowyBlad: 0.1, dwieTrzecie: 0.16 } as const;
export const DOKLADNOSC_DOMOW = { budynkow: 2000, typowyBlad: 0.09, dwieTrzecie: 0.14 } as const;

const PUSTE: Powierzchnie = {
  zabudowy: 0,
  calkowita: 0,
  scianyZewnetrzne: 0,
  komunikacja: 0,
  pomocnicze: 0,
  przegrody: 0,
  skosy: 0,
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
  /**
   * Ostatnia kondygnacja, gdy jest cofnięta albo w poddaszu: powierzchnia po obrysie, po odjęciu ścian i ta część
   * podłogi pod skosami, która nie liczy się do użytkowej [m²].
   */
  ostatnia?: { rzut: number; netto: number; skosy?: number };
}

export function daneBryly(
  rzut: Obszar,
  glebokosc: number,
  kondygnacje: number,
  opcje: { lokale?: number; cofnieta?: boolean; poddasze?: number } = {},
): DaneBryly {
  const p = pole(rzut);
  const o = rzut.reduce((s, r) => s + obwod(r), 0);
  const gora = opcje.cofnieta ? poOdsunieciu(p, o, MODEL.cofniecie) : 0;
  const netto = poOdsunieciu(p, o, MODEL.scianaZewnetrzna);
  return {
    rzut: p,
    netto,
    dlugosc: p / glebokosc,
    kondygnacje,
    lokale: opcje.lokale,
    ostatnia: gora
      ? { rzut: gora, netto: poOdsunieciu(gora, o - 8 * MODEL.cofniecie, MODEL.scianaZewnetrzna) }
      : opcje.poddasze !== undefined
        ? { rzut: p, netto: netto * opcje.poddasze, skosy: netto * (1 - opcje.poddasze) }
        : undefined,
  };
}

/** Pole po cofnięciu wszystkich ścian o `m`. Dla rzutów z kątami prostymi to wzór dokładny, a jest tysiąc razy szybszy. */
export const poOdsunieciu = (pole: number, obwod: number, m: number): number =>
  Math.max(0, pole - m * obwod + 4 * m * m);

/** Ile klatek ma budynek; do rysunku liczba całkowita, do powierzchni ułamek, żeby wynik nie skakał. */
export const liczbaKlatek = (dlugosc: number, oszczedny = false): number =>
  Math.max(1, dlugosc / (oszczedny ? OSZCZEDNY : MODEL).metryNaKlatke);

export interface OpcjePum {
  zabudowa: Zabudowa;
  /** Kondygnacja podziemna przejmuje rowerownię i pomieszczenia techniczne. */
  podziemie: boolean;
  parterUslugowy: boolean;
  /** Oszczędny rzut wariantu maksymalnego. */
  oszczedny?: boolean;
}

export function powierzchnieBryly(b: DaneBryly, o: OpcjePum): Powierzchnie {
  if (o.zabudowa === 'wielorodzinna') return blok(b, o);
  return czyUzytkowa(o.zabudowa) ? uzytkowy(b, UZYTKOWE[o.zabudowa as keyof typeof UZYTKOWE]) : domy(b);
}

/** Powierzchnia, którą się sprzedaje albo wynajmuje: mieszkania razem z lokalami użytkowymi [m²]. */
export const uzytkowa = (p: Pick<Powierzchnie, 'pum' | 'uslugi'>): number => p.pum + p.uslugi;

/** Biurowce, sklepy i hale: klatki z windami i sanitariatami co tyle metrów oraz ściany wewnętrzne. */
export const UZYTKOWE = {
  biurowa: { coIle: 45, trzon: 45, hol: 25, przegrody: 0.04 },
  handlowa: { coIle: 60, trzon: 0, hol: 25, przegrody: 0.05 },
  magazynowa: { coIle: 100, trzon: 0, hol: 20, przegrody: 0.03 },
} as const;

function uzytkowy(b: DaneBryly, m: (typeof UZYTKOWE)[keyof typeof UZYTKOWE]): Powierzchnie {
  const n = b.kondygnacje;
  const czesci = Math.max(1, b.dlugosc / m.coIle);
  const skosy = (n > 1 && b.ostatnia?.skosy) || 0;
  const komunikacja = Math.min(b.netto * n * 0.5, czesci * (m.trzon * n + m.hol));
  const netto = Math.max(0, b.netto * n - skosy - komunikacja);
  return {
    ...PUSTE,
    zabudowy: b.rzut,
    calkowita: b.rzut * n,
    scianyZewnetrzne: (b.rzut - b.netto) * n,
    komunikacja,
    skosy,
    przegrody: netto * m.przegrody,
    uslugi: netto * (1 - m.przegrody),
  };
}

function blok(b: DaneBryly, o: OpcjePum): Powierzchnie {
  const n = b.kondygnacje;
  const gora = b.ostatnia ?? b;
  const calkowita = b.rzut * (n - 1) + (n > 1 ? gora.rzut : b.rzut);
  const m = o.oszczedny ? OSZCZEDNY : MODEL;
  const klatki = liczbaKlatek(b.dlugosc, o.oszczedny);
  const trzon = n > 9 ? m.trzonWysoki : WT.czyWinda(n) ? m.trzonZWinda : m.trzonBezWindy;
  const komunikacja = klatki * (trzon * n + MODEL.wejscie);
  const pomocnicze = o.podziemie
    ? 0
    : WT.ROWEROWNIA + Math.max(MODEL.techniczneMin, MODEL.techniczneUdzial * calkowita);
  const parterNetto = Math.max(0, b.netto - klatki * (trzon + MODEL.wejscie) - pomocnicze);
  const pietraNetto =
    Math.max(0, b.netto - klatki * trzon) * Math.max(0, n - 2) + (n > 1 ? Math.max(0, gora.netto - klatki * trzon) : 0);
  const skosy = (n > 1 && b.ostatnia?.skosy) || 0;
  const uslugi = o.parterUslugowy ? parterNetto * (1 - m.przegrody) : 0;
  const mieszkalneNetto = pietraNetto + (o.parterUslugowy ? 0 : parterNetto);
  const pum = mieszkalneNetto * (1 - m.przegrody);
  return {
    zabudowy: b.rzut,
    calkowita,
    scianyZewnetrzne: (b.rzut - b.netto) * (n - 1) + (n > 1 ? gora.rzut - gora.netto - skosy : b.rzut - b.netto),
    komunikacja,
    pomocnicze,
    skosy,
    przegrody: (mieszkalneNetto + (o.parterUslugowy ? parterNetto : 0)) * m.przegrody,
    uslugi,
    pum,
  };
}

function domy(b: DaneBryly): Powierzchnie {
  const n = b.kondygnacje;
  const lokale = b.lokale ?? 1;
  const schody = n > 1 ? lokale * MODEL.schodyDomu * n : 0;
  const skosy = (n > 1 && b.ostatnia?.skosy) || 0;
  const netto = Math.max(0, b.netto * n - skosy - schody);
  return {
    zabudowy: b.rzut,
    calkowita: b.rzut * n,
    scianyZewnetrzne: (b.rzut - b.netto) * n,
    komunikacja: schody,
    pomocnicze: 0,
    skosy,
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
