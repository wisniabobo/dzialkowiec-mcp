import type { Obszar } from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import { type Przekroj, przekroj, type WymogiDachu } from './dach.js';
import { type DaneBryly, daneBryly, liczbaKlatek, MODEL, powierzchnieBryly, zsumuj } from './pum.js';
import { RODZAJE } from './rodzaje.js';
import type { Ograniczenie, Parkowanie, Powierzchnie, Zabudowa } from './typy.js';
import { rzuty, type Skrzydlo, skroc } from './uklad.js';

/** Limity po rozstrzygnięciu, co wynika z planu, co z przepisu, a co z założeń. */
export interface Limity {
  powierzchniaDzialki: number;
  intensywnosc: number;
  zabudowa: number;
  zielen: number;
  wysokosc: number;
  kondygnacje: number;
  miejscNaMieszkanie: number;
  miejscNa100m2: number;
  miejscNa100m2Uslug: number;
  minDzialka: number;
  /** Najwięcej domów na terenie; Infinity, gdy nikt tego nie ograniczył. */
  maksDomow: number;
  /** Ile zabudowy zajmują budynki, które zostają na działce [m²]. */
  stoi?: { zabudowa: number; calkowita: number; domy: number };
}

export interface Program {
  zabudowa: Zabudowa;
  srednieMieszkanie: number;
  wysokoscKondygnacji: number;
  parterUslugowy: boolean;
  /** Wariant maksymalny: oszczędny rzut, zielony dach, garaż po granicę, pełna ostatnia kondygnacja. */
  maks: boolean;
  /** Najkrótszy budynek [m]; plomba w pierzei bywa węższa niż wolno stojący blok. */
  minDlugosc: number;
  /** Dach stromy nakazany w planie; bez niego dach jest płaski. */
  dach?: WymogiDachu;
}

/** Powierzchnia terenu na jedno miejsce razem z drogą manewrową i dojazdem [m²]. */
export const TEREN = {
  miejsceNaziemne: 26,
  miejscePodziemne: 33,
  dojazd: 60,
  rampa: 75,
  dojscieNaKlatke: 27,
  odpady: 18,
  naDomSzeregowy: 45,
  naDomWolny: 62,
} as const;

export interface Stan {
  skrzydla: Skrzydlo[];
  rzuty: Obszar[];
  kondygnacje: number;
  powierzchnie: Powierzchnie;
  mieszkania: number;
  miejsca: number;
  zielen: number;
  garaz: number;
  poziomyGarazu: number;
  naruszenia: Ograniczenie[];
  /** Przekrój pod dachem stromym. */
  przekroj?: Przekroj;
}

/** Ile budynek wystaje ponad same kondygnacje: cokół nad terenem i stropodach [m]. */
export const naddatek = (maks: boolean) => (maks ? { cokol: 0.15, dach: 0.45 } : { cokol: 0.45, dach: 0.55 });
type Wysokosci = Pick<Program, 'wysokoscKondygnacji' | 'maks'>;

export const wysokoscBudynku = (n: number, p: Wysokosci): number => {
  const { cokol, dach } = naddatek(p.maks);
  return cokol + dach + n * p.wysokoscKondygnacji;
};

export const kondygnacjeZWysokosci = (h: number, p: Wysokosci): number => {
  const { cokol, dach } = naddatek(p.maks);
  return Math.max(1, Math.floor((h - cokol - dach) / p.wysokoscKondygnacji + 1e-6));
};

/** Na jakiej szerokości opierają się połacie: to krótszy bok budynku. */
const rozpietosc = (s: Skrzydlo[]): number => (s[0] ? Math.min(s[0].dlugosc, s[0].glebokosc) : 12);
/** Przekrój budynku pod dachem stromym; `undefined` przy płaskim, `null`, gdy taki budynek łamie plan. */
export const przekrojPod = (s: Skrzydlo[], n: number, p: Program): Przekroj | null | undefined =>
  p.dach && przekroj(n, rozpietosc(s), p.dach, p.wysokoscKondygnacji, naddatek(p.maks).cokol);

/** Dach płaski mieści zieleń na ok. 70% powierzchni; do bilansu liczy się połowa (UPZP art. 2 pkt 28). */
export const ZIELONY_DACH = 0.7;
/** Połowa zielonego dachu, ale tylko tyle, ile brakuje do limitu [m²]. */
export const zielenNaDachu = (maks: boolean, zabudowa: number, brakuje: number): number =>
  maks ? Math.max(0, Math.min(0.5 * ZIELONY_DACH * zabudowa, brakuje)) : 0;

/** Do 20 mieszkań nie trzeba placu zabaw (§ 33). Przy 21–24 opłaca się zrobić 20 trochę większych. */
const ileMieszkan = (pum: number, srednie: number, maks: boolean): number => {
  const m = Math.floor(pum / srednie);
  return maks && m > 20 && m <= 24 ? 20 : m;
};

export function liczbaMiejsc(l: Limity, mieszkania: number, p: Powierzchnie): number {
  const mieszkaniowe = l.miejscNa100m2 > 0 ? (p.pum / 100) * l.miejscNa100m2 : mieszkania * l.miejscNaMieszkanie;
  return Math.ceil(mieszkaniowe - 1e-9) + Math.ceil((p.uslugi / 100) * l.miejscNa100m2Uslug - 1e-9);
}

/** Szybki, analityczny bilans układu. Rysunek terenu weryfikuje go później na siatce. */
export function policzStan(skrzydla: Skrzydlo[], n: number, l: Limity, pr: Program, parkowanie: Parkowanie): Stan {
  return stanRzutow(rzuty(skrzydla), skrzydla, n, l, pr, parkowanie);
}

/** To samo dla gotowych obrysów, np. z rysunku architekta; `skrzydla` dają wtedy tylko głębokość i kierunek. */
export function stanRzutow(
  obrysy: Obszar[],
  skrzydla: Skrzydlo[],
  n: number,
  l: Limity,
  pr: Program,
  parkowanie: Parkowanie,
): Stan {
  const A = l.powierzchniaDzialki;
  const stoi = l.stoi ?? { zabudowa: 0, calkowita: 0, domy: 0 };
  /** Teren, którego nie zajmuje to, co już stoi. */
  const wolne = A - stoi.zabudowa;
  const wielorodzinna = pr.zabudowa === 'wielorodzinna';
  const rodzaj = RODZAJE[pr.zabudowa];
  const glebokosc = skrzydla[0]?.glebokosc ?? 12;
  const dach = przekrojPod(skrzydla, n, pr);
  const bryly: DaneBryly[] = obrysy.map((r) => {
    const b = daneBryly(r, glebokosc, n, {
      cofnieta: wielorodzinna && !pr.maks && !pr.dach && n >= MODEL.cofnietaOd,
      poddasze: dach?.poddasze ? dach.udzial : undefined,
    });
    return { ...b, lokale: liczbaDomow(pr.zabudowa, b.dlugosc) };
  });
  const podziemie = rodzaj.garaz && parkowanie === 'podziemne';
  const powierzchnie = zsumuj(
    bryly.map((b) =>
      powierzchnieBryly(b, {
        zabudowa: pr.zabudowa,
        podziemie,
        parterUslugowy: pr.parterUslugowy,
        oszczedny: pr.maks,
      }),
    ),
  );
  const mieszkania = wielorodzinna
    ? ileMieszkan(powierzchnie.pum, pr.srednieMieszkanie, pr.maks)
    : rodzaj.ciagly
      ? 0
      : bryly.reduce((s, b) => s + (b.lokale ?? 1), 0);
  const miejsca = liczbaMiejsc(l, mieszkania, powierzchnie);

  let garaz = 0;
  let poziomyGarazu = 0;
  let zielen: number;
  if (rodzaj.ciagly) {
    const klatki = bryly.reduce((s, b) => s + Math.round(liczbaKlatek(b.dlugosc, pr.maks)), 0);
    const plac = WT.placZabaw(mieszkania);
    // Przy hali najwięcej terenu zabiera plac manewrowy wzdłuż doków.
    const manewry = skrzydla.reduce((s, q) => s + (q.plac ? q.dlugosc * q.plac.glebokosc : 0), 0);
    const wspolne = klatki * TEREN.dojscieNaKlatke + TEREN.odpady + plac * 0.8 + manewry;
    if (podziemie) {
      const potrzeba = miejsca * TEREN.miejscePodziemne;
      const maks = wolne * (pr.maks ? 0.95 : 0.82);
      poziomyGarazu = potrzeba <= maks * 0.75 ? 1 : potrzeba <= maks * 1.7 ? 2 : 3;
      garaz = Math.min(maks, potrzeba / poziomyGarazu);
      const pozaBudynkiem = Math.max(0, garaz - powierzchnie.zabudowy * 0.95);
      const utwardzone = wspolne + TEREN.rampa;
      const grunt = Math.max(0, wolne - powierzchnie.zabudowy - pozaBudynkiem - TEREN.rampa);
      const strop = Math.max(0, pozaBudynkiem - Math.max(0, utwardzone - TEREN.rampa));
      zielen = (grunt + 0.5 * strop) / A;
    } else {
      const utwardzone = miejsca * TEREN.miejsceNaziemne + TEREN.dojazd + wspolne;
      zielen = Math.max(0, wolne - powierzchnie.zabudowy - utwardzone) / A;
    }
  } else {
    const naDom = pr.zabudowa === 'szeregowa' ? TEREN.naDomSzeregowy : TEREN.naDomWolny;
    zielen = Math.max(0, wolne - powierzchnie.zabudowy - mieszkania * naDom) / A;
  }

  zielen += zielenNaDachu(pr.maks && wielorodzinna && !pr.dach, powierzchnie.zabudowy, (l.zielen - zielen) * A) / A;

  const naruszenia: Ograniczenie[] = [];
  const eps = 1e-6;
  if (dach === null) naruszenia.push('wysokość');
  if (powierzchnie.calkowita + stoi.calkowita > l.intensywnosc * A * (1 + eps))
    naruszenia.push('intensywność zabudowy');
  if (powierzchnie.zabudowy + stoi.zabudowa > l.zabudowa * A * (1 + eps)) naruszenia.push('powierzchnia zabudowy');
  if (zielen < l.zielen - eps) naruszenia.push('zieleń i parking');
  const domow = mieszkania + stoi.domy;
  if (!rodzaj.ciagly && l.minDzialka > 0 && domow > 1 && domow > (A * 0.88) / l.minDzialka)
    naruszenia.push('minimalna działka na dom');
  if (!rodzaj.ciagly && mieszkania > l.maksDomow) naruszenia.push('podana liczba domów');
  return {
    skrzydla,
    rzuty: obrysy,
    kondygnacje: n,
    powierzchnie,
    mieszkania,
    miejsca,
    zielen,
    garaz,
    poziomyGarazu,
    naruszenia,
    ...(dach ? { przekroj: dach } : {}),
  };
}

/** Szerokość segmentu w szeregu [m]. */
export const SEGMENT = 6.5;
/** Szerokość plomby między ścianami w granicach działki [m]. */
export const MIN_PLOMBA = 9;
export const MIN_DLUGOSC: Record<Zabudowa, number> = {
  wielorodzinna: RODZAJE.wielorodzinna.minDlugosc,
  szeregowa: 3 * SEGMENT,
  blizniacza: 15,
  jednorodzinna: 9,
  biurowa: RODZAJE.biurowa.minDlugosc,
  handlowa: RODZAJE.handlowa.minDlugosc,
  magazynowa: RODZAJE.magazynowa.minDlugosc,
};

/** Ile domów mieści budynek danej długości. Dla bloku i budynków użytkowych `undefined`. */
export function liczbaDomow(zabudowa: Zabudowa, dlugosc: number): number | undefined {
  if (RODZAJE[zabudowa].ciagly) return undefined;
  if (zabudowa === 'szeregowa') return Math.max(1, Math.round(dlugosc / SEGMENT));
  return zabudowa === 'blizniacza' ? 2 : 1;
}

/** Odejmuje jeden segment od najkrótszego szeregu albo cały najmniejszy budynek. */
export function odejmijDom(lista: Skrzydlo[], zabudowa: Zabudowa): Skrzydlo[] {
  const i = lista.reduce((naj, s, k) => (s.dlugosc <= (lista[naj] as Skrzydlo).dlugosc ? k : naj), 0);
  const krotszy = (lista[i]?.dlugosc ?? 0) - SEGMENT;
  return zabudowa === 'szeregowa' && krotszy >= MIN_DLUGOSC.szeregowa - 1e-6
    ? lista.map((q, k) => (k === i ? { ...q, dlugosc: krotszy } : q))
    : lista.filter((_, k) => k !== i);
}

/** Największy układ mieszczący się w limitach oraz to, co nie pozwala mu urosnąć. */
export function dopasuj(
  skrzydla: Skrzydlo[],
  n: number,
  l: Limity,
  pr: Program,
  parkowanie: Parkowanie,
): { stan: Stan; ogranicza: Ograniczenie | null } | null {
  if (skrzydla.length === 0 || przekrojPod(skrzydla, n, pr) === null) return null;
  const pelny = policzStan(skrzydla, n, l, pr, parkowanie);
  if (pelny.naruszenia.length === 0) return { stan: pelny, ogranicza: null };
  const minL = pr.minDlugosc;

  if (!RODZAJE[pr.zabudowa].ciagly) {
    // Domy ubywają po sztuce: od najkrótszych szeregów i ostatnich segmentów.
    let lista = [...skrzydla];
    let ostatnie = pelny.naruszenia;
    while (lista.length > 0) {
      lista = odejmijDom(lista, pr.zabudowa);
      if (lista.length === 0) return null;
      const st = policzStan(lista, n, l, pr, parkowanie);
      if (st.naruszenia.length === 0) return { stan: st, ogranicza: ostatnie[0] ?? null };
      ostatnie = st.naruszenia;
    }
    return null;
  }

  let dol = 0;
  let gora = 1;
  let dobry: Stan | null = null;
  let powod = pelny.naruszenia;
  for (let i = 0; i < 14; i++) {
    const f = (dol + gora) / 2;
    const s = skroc(skrzydla, f, minL);
    const st = s.length ? policzStan(s, n, l, pr, parkowanie) : null;
    if (!st) {
      dol = f;
    } else if (st.naruszenia.length === 0) {
      dobry = st;
      dol = f;
    } else {
      powod = st.naruszenia;
      gora = f;
    }
  }
  return dobry ? { stan: dobry, ogranicza: powod[0] ?? null } : null;
}
