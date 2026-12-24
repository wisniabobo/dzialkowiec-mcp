import { stronaSwiata } from '../geo/dzialka.js';
import {
  type Obszar,
  odleglosc,
  type Pierscien,
  type Prostokat,
  type Punkt,
  promien,
  ramkaObszaru,
} from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import { stopnieDachu } from './dach.js';
import type { Bryla, BudynekSasiada, Naslonecznienie } from './typy.js';

/** Położenie Słońca: kierunek poziomy (wektor jednostkowy) i tangens wysokości nad horyzontem. */
export interface PozycjaSlonca {
  dx: number;
  dy: number;
  tan: number;
  /** Godziny względem górowania Słońca. */
  godzina: number;
}

/**
 * Słońce w dniu równonocy (deklinacja 0). Czas liczymy od górowania Słońca, tak jak § 56 WT,
 * więc nie potrzeba strefy czasowej ani długości geograficznej.
 * `zbieznosc` to kąt między północą siatki PUWG 1992 a północą geograficzną [rad].
 */
export function sloncePodczasRownonocy(
  szerokosc: number,
  zbieznosc = 0,
  okno: number = WT.NASLONECZNIENIE.oknoGodzin,
  krokMinut = 10,
): PozycjaSlonca[] {
  const fi = (szerokosc * Math.PI) / 180;
  const c = Math.cos(zbieznosc);
  const s = Math.sin(zbieznosc);
  const wynik: PozycjaSlonca[] = [];
  // Środek każdego przedziału, żeby suma kroków dała dokładnie długość okna.
  for (let m = -okno * 60 + krokMinut / 2; m < okno * 60; m += krokMinut) {
    const H = ((m / 60) * 15 * Math.PI) / 180;
    const e = -Math.sin(H);
    const n = -Math.sin(fi) * Math.cos(H);
    const g = Math.cos(fi) * Math.cos(H);
    const pozioma = Math.hypot(e, n);
    if (g <= 0) continue;
    const ex = e / pozioma;
    const ny = n / pozioma;
    wynik.push({ dx: ex * c - ny * s, dy: ex * s + ny * c, tan: g / pozioma, godzina: m / 60 });
  }
  return wynik;
}

/** Zbieżność południków układu PUWG 1992 (południk osiowy 19°E) [rad]. */
export const zbieznoscPuwg = (dlugosc: number, szerokosc: number): number =>
  (((dlugosc - 19) * Math.PI) / 180) * Math.sin((szerokosc * Math.PI) / 180);

export interface Przeszkoda {
  rzut: Obszar;
  wysokosc: number;
  ramka: Prostokat;
}
export const przeszkoda = (rzut: Obszar, wysokosc: number): Przeszkoda => ({
  rzut,
  wysokosc,
  ramka: ramkaObszaru(rzut),
});

/** Budynek jako przeszkoda dla światła: pudełko, a pod dachem stromym ściany po okap i połacie w kilku stopniach. */
export const przeszkodyBryly = (b: Pick<Bryla, 'rzut' | 'wysokosc' | 'dach'>): Przeszkoda[] =>
  b.dach
    ? [
        przeszkoda([b.rzut], b.dach.okap),
        ...stopnieDachu(b.rzut, b.dach.okap, b.wysokosc).map((s) => przeszkoda(s.rzut, s.wysokosc)),
      ]
    : [przeszkoda([b.rzut], b.wysokosc)];

const trafiaWRamke = (p: Punkt, dx: number, dy: number, r: Prostokat, zasieg: number): boolean => {
  let t0 = 0;
  let t1 = zasieg;
  for (const [o, d, a, b] of [
    [p.x, dx, r.minX, r.maxX],
    [p.y, dy, r.minY, r.maxY],
  ] as const) {
    if (Math.abs(d) < 1e-12) {
      if (o < a || o > b) return false;
      continue;
    }
    const u = (a - o) / d;
    const v = (b - o) / d;
    t0 = Math.max(t0, Math.min(u, v));
    t1 = Math.min(t1, Math.max(u, v));
  }
  return t0 <= t1;
};

/** Ile godzin słońca dostaje punkt na wysokości `z`. Normalna `null` = pozioma powierzchnia (plac zabaw). */
export function godzinySlonca(
  p: Punkt,
  z: number,
  normalna: Punkt | null,
  przeszkody: Przeszkoda[],
  slonce: PozycjaSlonca[],
): number {
  const minSin = Math.sin((WT.NASLONECZNIENIE.minKatDoSciany * Math.PI) / 180);
  const start = normalna ? { x: p.x + normalna.x * 0.05, y: p.y + normalna.y * 0.05 } : p;
  const krok = slonce.length > 1 ? (slonce[1] as PozycjaSlonca).godzina - (slonce[0] as PozycjaSlonca).godzina : 0;
  let suma = 0;
  // Najdłuższy cień rzuca Słońce najniżej nad horyzontem; budynki poza jego zasięgiem można pominąć od razu.
  const najnizej = slonce.reduce((m, s) => Math.min(m, s.tan), Infinity);
  const blisko = przeszkody.filter((b) => {
    const ponad = b.wysokosc - z;
    if (ponad <= 0) return false;
    const dx = Math.max(b.ramka.minX - p.x, 0, p.x - b.ramka.maxX);
    const dy = Math.max(b.ramka.minY - p.y, 0, p.y - b.ramka.maxY);
    return Math.hypot(dx, dy) < ponad / najnizej;
  });
  for (const s of slonce) {
    if (normalna && s.dx * normalna.x + s.dy * normalna.y < minSin) continue;
    let cien = false;
    for (const b of blisko) {
      const ponad = b.wysokosc - z;
      const zasieg = ponad / s.tan;
      if (!trafiaWRamke(start, s.dx, s.dy, b.ramka, zasieg)) continue;
      if (promien(start, s.dx, s.dy, b.rzut) < zasieg) {
        cien = true;
        break;
      }
    }
    if (!cien) suma += krok;
  }
  return suma;
}

/**
 * § 12: czy przed oknem jest wolny kąt 60°. Sprawdzamy promienie w zakresie 30–150° do lica ściany.
 * Promień jest zasłonięty, gdy przeszkoda stoi bliżej niż jej wysokość ponad parapetem (maks. 35 m).
 */
export function przesloniete(
  p: Punkt,
  z: number,
  normalna: Punkt,
  przeszkody: Przeszkoda[],
  srodmiejska: boolean,
): boolean {
  // Promień zaczyna się 5 cm przed ścianą, żeby nie trafił w nią samą. Te 5 cm doliczamy z powrotem do odległości.
  const PRZED = 0.05;
  const start = { x: p.x + normalna.x * PRZED, y: p.y + normalna.y * PRZED };
  const zakres = 90 - WT.PRZESLANIANIE.katOdLica;
  const krok = 3;
  let wolny = 0;
  for (let a = -zakres; a <= zakres; a += krok) {
    const r = (a * Math.PI) / 180;
    const dx = normalna.x * Math.cos(r) - normalna.y * Math.sin(r);
    const dy = normalna.x * Math.sin(r) + normalna.y * Math.cos(r);
    const zaslania = przeszkody.some((b) => {
      const wymagana = Math.min(WT.PRZESLANIANIE.maksOdleglosc, b.wysokosc - z) * (srodmiejska ? 0.5 : 1);
      return (
        wymagana > 0 &&
        trafiaWRamke(start, dx, dy, b.ramka, wymagana) &&
        promien(start, dx, dy, b.rzut) + PRZED < wymagana - 1e-6
      );
    });
    wolny = zaslania ? 0 : wolny + (a === -zakres ? 0 : krok);
    if (wolny >= WT.PRZESLANIANIE.katWolny) return false;
  }
  return true;
}

export interface PunktElewacji extends Punkt {
  normalna: Punkt;
  dlugosc: number;
  strona: string;
}

/** Punkty co ok. 4 m na elewacjach dłuższych niż 4 m (krótsze odcinki to załamania i wnęki). */
export function punktyElewacji(rzut: Obszar, bezOkien: readonly number[] = [], co = 4): PunktElewacji[] {
  const wynik: PunktElewacji[] = [];
  for (const r of rzut)
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Punkt;
      const b = r[(i + 1) % r.length] as Punkt;
      const L = odleglosc(a, b);
      if (L < 4 || bezOkien.includes(i)) continue;
      const normalna = { x: (b.y - a.y) / L, y: -(b.x - a.x) / L };
      const n = Math.max(1, Math.round(L / co));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        wynik.push({
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
          normalna,
          dlugosc: L / n,
          strona: stronaSwiata(normalna.x, normalna.y),
        });
      }
    }
  return wynik;
}

/** Wysokość dolnej krawędzi okna parteru nad terenem [m]: 0,45 m cokołu i 0,85 m parapetu. */
export const OKNO_PARTERU = 0.45 + WT.PRZESLANIANIE.parapet;

export function zbadajSlonce(
  bryly: Bryla[],
  sasiedzi: BudynekSasiada[],
  slonce: PozycjaSlonca[],
  srodmiejska: boolean,
): Naslonecznienie & { przeslonieteUdzial: number; sasiedziPrzeslonieci: number; bezSlonca: number } {
  const wymagane = srodmiejska ? WT.NASLONECZNIENIE.godzinySrodmiejska : WT.NASLONECZNIENIE.godziny;
  const obce = sasiedzi.map((s) => przeszkoda(s.rzut, s.wysokosc));
  const nowe = bryly.flatMap(przeszkodyBryly);
  const wszystko = [...obce, ...nowe];

  let dobra = 0;
  let razem = 0;
  let zaslonieta = 0;
  let dlugoscElewacji = 0;
  const strony = new Map<string, { slaba: number; cala: number }>();
  const punkty: Naslonecznienie['punkty'] = [];
  // Budynki, w których żadne okno nie ma wymaganego słońca. Dla domu to rozstrzyga: wystarczy jeden pokój (§ 56).
  let bezSlonca = 0;
  for (const b of bryly) {
    let najlepiej = 0;
    for (const p of punktyElewacji([b.rzut], b.slepe)) {
      const s = strony.get(p.strona) ?? { slaba: 0, cala: 0 };
      // Im wyżej, tym więcej słońca, więc patrzymy na parter, środek i ostatnie piętro.
      const poziomy = [...new Set([0, Math.floor((b.kondygnacje - 1) / 2), b.kondygnacje - 1])];
      for (const k of poziomy) {
        const h = godzinySlonca(p, OKNO_PARTERU + k * b.wysokoscKondygnacji, p.normalna, wszystko, slonce);
        najlepiej = Math.max(najlepiej, h);
        const waga = p.dlugosc / poziomy.length;
        s.cala += waga;
        razem += waga;
        if (h + 1e-6 >= wymagane) dobra += waga;
        else s.slaba += waga;
        if (k === 0) punkty.push({ x: p.x, y: p.y, godziny: h });
      }
      strony.set(p.strona, s);
      dlugoscElewacji += p.dlugosc;
      if (przesloniete(p, OKNO_PARTERU, p.normalna, wszystko, srodmiejska)) zaslonieta += p.dlugosc;
    }
    if (najlepiej + 1e-6 < wymagane) bezSlonca++;
  }

  let zbadani = 0;
  let pogorszeni = 0;
  let przeslonieci = 0;
  for (const s of sasiedzi) {
    if (!s.mieszkalny) continue;
    for (const p of punktyElewacji(s.rzut)) {
      const zwrocona = nowe.some(
        (n) =>
          ((n.ramka.minX + n.ramka.maxX) / 2 - p.x) * p.normalna.x +
            ((n.ramka.minY + n.ramka.maxY) / 2 - p.y) * p.normalna.y >
          0,
      );
      if (!zwrocona) continue;
      const przed = godzinySlonca(p, OKNO_PARTERU, p.normalna, obce, slonce);
      zbadani++;
      if (przed + 1e-6 >= wymagane && godzinySlonca(p, OKNO_PARTERU, p.normalna, wszystko, slonce) + 1e-6 < wymagane)
        pogorszeni++;
      if (
        przesloniete(p, OKNO_PARTERU, p.normalna, wszystko, srodmiejska) &&
        !przesloniete(p, OKNO_PARTERU, p.normalna, obce, srodmiejska)
      )
        przeslonieci++;
    }
  }
  return {
    udzial: razem ? dobra / razem : 0,
    wymaganeGodziny: wymagane,
    slabeStrony: [...strony].filter(([, v]) => v.slaba > v.cala * 0.5 && v.cala > 6).map(([k]) => k),
    sasiedziPogorszeni: pogorszeni,
    sasiedziZbadani: zbadani,
    przeslonieteUdzial: dlugoscElewacji ? zaslonieta / dlugoscElewacji : 0,
    sasiedziPrzeslonieci: przeslonieci,
    bezSlonca,
    punkty,
  };
}

/** Oś pierścienia do podpisów i kamery. */
export const srodekPierscienia = (r: Pierscien): Punkt => {
  const b = ramkaObszaru([r]);
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
};
