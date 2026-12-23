import type { Obszar } from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import { type DaneBryly, daneBryly, MODEL, powierzchnieBryly, zsumuj } from './pum.js';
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
}

export interface Program {
  zabudowa: Zabudowa;
  srednieMieszkanie: number;
  wysokoscKondygnacji: number;
  parterUslugowy: boolean;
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
}

export const wysokoscBudynku = (n: number, wysokoscKondygnacji: number): number =>
  // 0,45 m cokołu nad terenem i 0,55 m stropodachu z attyką.
  1 + n * wysokoscKondygnacji;

export const kondygnacjeZWysokosci = (h: number, wysokoscKondygnacji: number): number =>
  Math.max(1, Math.floor((h - 1) / wysokoscKondygnacji + 1e-6));

export function liczbaMiejsc(l: Limity, mieszkania: number, p: Powierzchnie): number {
  const mieszkaniowe = l.miejscNa100m2 > 0 ? (p.pum / 100) * l.miejscNa100m2 : mieszkania * l.miejscNaMieszkanie;
  return Math.ceil(mieszkaniowe - 1e-9) + Math.ceil((p.uslugi / 100) * l.miejscNa100m2Uslug - 1e-9);
}

/** Szybki, analityczny bilans układu. Rysunek terenu weryfikuje go później na siatce. */
export function policzStan(skrzydla: Skrzydlo[], n: number, l: Limity, pr: Program, parkowanie: Parkowanie): Stan {
  const A = l.powierzchniaDzialki;
  const obrysy = rzuty(skrzydla);
  const wielorodzinna = pr.zabudowa === 'wielorodzinna';
  const glebokosc = skrzydla[0]?.glebokosc ?? 12;
  const bryly: DaneBryly[] = obrysy.map((r) => {
    const b = daneBryly(r, glebokosc, n);
    return { ...b, lokale: liczbaDomow(pr.zabudowa, b.dlugosc) };
  });
  const podziemie = wielorodzinna && parkowanie === 'podziemne';
  const powierzchnie = zsumuj(
    bryly.map((b) => powierzchnieBryly(b, { zabudowa: pr.zabudowa, podziemie, parterUslugowy: pr.parterUslugowy })),
  );
  const mieszkania = wielorodzinna
    ? Math.floor(powierzchnie.pum / pr.srednieMieszkanie)
    : bryly.reduce((s, b) => s + (b.lokale ?? 1), 0);
  const miejsca = liczbaMiejsc(l, mieszkania, powierzchnie);

  let garaz = 0;
  let poziomyGarazu = 0;
  let zielen: number;
  if (wielorodzinna) {
    const klatki = bryly.reduce((s, b) => s + Math.max(1, Math.round(b.dlugosc / MODEL.metryNaKlatke)), 0);
    const plac = WT.placZabaw(mieszkania);
    const wspolne = klatki * TEREN.dojscieNaKlatke + TEREN.odpady + plac * 0.8;
    if (podziemie) {
      const potrzeba = miejsca * TEREN.miejscePodziemne;
      const maks = A * 0.82;
      poziomyGarazu = potrzeba <= maks * 0.75 ? 1 : potrzeba <= maks * 1.7 ? 2 : 3;
      garaz = Math.min(maks, potrzeba / poziomyGarazu);
      const pozaBudynkiem = Math.max(0, garaz - powierzchnie.zabudowy * 0.95);
      const utwardzone = wspolne + TEREN.rampa;
      const grunt = Math.max(0, A - powierzchnie.zabudowy - pozaBudynkiem - TEREN.rampa);
      const strop = Math.max(0, pozaBudynkiem - Math.max(0, utwardzone - TEREN.rampa));
      zielen = (grunt + 0.5 * strop) / A;
    } else {
      const utwardzone = miejsca * TEREN.miejsceNaziemne + TEREN.dojazd + wspolne;
      zielen = Math.max(0, A - powierzchnie.zabudowy - utwardzone) / A;
    }
  } else {
    const naDom = pr.zabudowa === 'szeregowa' ? TEREN.naDomSzeregowy : TEREN.naDomWolny;
    zielen = Math.max(0, A - powierzchnie.zabudowy - mieszkania * naDom) / A;
  }

  const naruszenia: Ograniczenie[] = [];
  const eps = 1e-6;
  if (powierzchnie.calkowita > l.intensywnosc * A * (1 + eps)) naruszenia.push('intensywność zabudowy');
  if (powierzchnie.zabudowy > l.zabudowa * A * (1 + eps)) naruszenia.push('powierzchnia zabudowy');
  if (zielen < l.zielen - eps) naruszenia.push('zieleń i parking');
  if (!wielorodzinna && l.minDzialka > 0 && mieszkania > 1 && mieszkania > (A * 0.88) / l.minDzialka)
    naruszenia.push('minimalna działka na dom');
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
  };
}

/** Szerokość segmentu w szeregu [m]. */
export const SEGMENT = 6.5;
export const MIN_DLUGOSC: Record<Zabudowa, number> = {
  wielorodzinna: 14,
  szeregowa: 3 * SEGMENT,
  blizniacza: 15,
  jednorodzinna: 9,
};

/** Ile domów mieści budynek danej długości. Dla bloku `undefined`: tam liczymy mieszkania. */
export function liczbaDomow(zabudowa: Zabudowa, dlugosc: number): number | undefined {
  if (zabudowa === 'wielorodzinna') return undefined;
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
  if (skrzydla.length === 0) return null;
  const pelny = policzStan(skrzydla, n, l, pr, parkowanie);
  if (pelny.naruszenia.length === 0) return { stan: pelny, ogranicza: null };
  const minL = MIN_DLUGOSC[pr.zabudowa];

  if (pr.zabudowa !== 'wielorodzinna') {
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
