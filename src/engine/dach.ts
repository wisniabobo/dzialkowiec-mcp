import { type Obszar, odleglosc, type Pierscien, type Punkt } from '../geo/geometria.js';
import { MODEL } from './pum.js';

/**
 * Dach stromy: dwie połacie o równym spadku, kalenica wzdłuż dłuższej osi budynku. Z kąta, okapu i wysokości
 * z planu wynika, czy nad pełnymi kondygnacjami zmieści się poddasze i ile jego podłogi liczy się do powierzchni.
 */
export interface WymogiDachu {
  /** Dopuszczalny kąt nachylenia połaci [°]. */
  kat: [number, number];
  /** Najwyższe położenie okapu i kalenicy nad terenem [m]; Infinity, gdy plan ich nie ogranicza. */
  okap: number;
  kalenica: number;
  /** Tyle kondygnacji może być pełnych; każda następna tylko w poddaszu. */
  pelne: number;
}

export interface Przekroj {
  pelne: number;
  /** Czy ostatnia kondygnacja to poddasze użytkowe. */
  poddasze: boolean;
  kat: number;
  okap: number;
  kalenica: number;
  /** Jaka część powierzchni podłogi poddasza liczy się do użytkowej. */
  udzial: number;
}

/** Gdy plan nakazuje dach stromy, ale nie podaje kąta: najczęstszy zakres w polskich planach [°]. */
export const KAT_DOMYSLNY: [number, number] = [30, 45];
const KAT_TYPOWY = 35;
/** „Do 35°” bez dolnej granicy: poniżej 20° dachówka nie jest szczelna bez dodatkowych warstw [°]. */
const MIN_STROMY = 20;
/** Krokwie z ociepleniem i pokryciem, mierzone prostopadle do połaci [m]. */
const GRUBOSC = 0.35;
/** Najwyższa ścianka kolankowa, przy której to jeszcze poddasze, a nie piętro [m]. */
const MAKS_KOLANKOWA = 1.2;
/** Strop nad ostatnią pełną kondygnacją i murłata [m]. */
const MURLATA = 0.25;
/**
 * Powierzchnia pod skosem: od 2,20 m wysokości liczy się w całości, od 1,40 m w połowie, niżej wcale
 * (rozporządzenie o projekcie budowlanym, § 20 ust. 1 pkt 4 lit. b).
 */
const PELNA_WYSOKOSC = 2.2;
const POLOWA_WYSOKOSCI = 1.4;
/** Poddasze ma sens, gdy da się na nim stanąć na pasie co najmniej tej szerokości [m]. */
const MIN_PAS = 2.4;
const DO_STANIA = 1.9;

const tg = (kat: number) => Math.tan((kat * Math.PI) / 180);
const cos = (kat: number) => Math.cos((kat * Math.PI) / 180);

export const zakresKata = (k: [number, number] | undefined): [number, number] =>
  k ? [Math.min(k[1], Math.max(k[0], MIN_STROMY)), k[1]] : KAT_DOMYSLNY;

/** Udział powierzchni użytkowej na poddaszu o danej ściance kolankowej; 0, gdy nie ma gdzie stanąć. */
function udzialPodSkosem(rozpietosc: number, kat: number, kolankowa: number): number {
  const pol = rozpietosc / 2 - MODEL.scianaZewnetrzna;
  if (pol <= 0) return 0;
  const doWysokosci = (h: number) => Math.min(pol, Math.max(0, (h - kolankowa) / tg(kat)));
  if (2 * (pol - doWysokosci(DO_STANIA)) < MIN_PAS) return 0;
  const [x1, x2] = [doWysokosci(POLOWA_WYSOKOSCI), doWysokosci(PELNA_WYSOKOSC)];
  return (pol - x2 + 0.5 * (x2 - x1)) / pol;
}

/**
 * Przekrój budynku o `n` kondygnacjach nadziemnych. Gdy wszystkie mogą być pełne, dach jest nieużytkowy; w przeciwnym
 * razie ostatnia trafia pod połać. Null, gdy takiego budynku plan nie dopuszcza.
 */
export function przekroj(n: number, rozpietosc: number, w: WymogiDachu, h: number, cokol: number): Przekroj | null {
  const [min, maks] = w.kat;
  const zimny = (): Przekroj | null => {
    const okap = cokol + n * h + MURLATA;
    if (n > w.pelne || okap > w.okap + 1e-6) return null;
    // Nad pełnym piętrem dach ma typowy spadek, a niższy dopiero wtedy, gdy wymusza to kalenica.
    for (let kat = Math.max(min, Math.min(maks, KAT_TYPOWY)); kat >= min - 1e-9; kat -= 1) {
      const kalenica = okap + (rozpietosc / 2) * tg(kat);
      if (kalenica <= w.kalenica + 1e-6) return { pelne: n, poddasze: false, kat, okap, kalenica, udzial: 1 };
    }
    return null;
  };
  const cieply = (): Przekroj | null => {
    const pelne = n - 1;
    if (pelne < 1 || pelne > w.pelne) return null;
    const podloga = cokol + pelne * h;
    let naj: Przekroj | null = null;
    for (let kat = min; kat <= maks + 1e-9; kat += 1)
      for (let k = Math.round(MAKS_KOLANKOWA * 10); k >= 0; k--) {
        const okap = podloga + k / 10 - MODEL.scianaZewnetrzna * tg(kat) + GRUBOSC / cos(kat);
        const kalenica = okap + (rozpietosc / 2) * tg(kat);
        if (okap > w.okap + 1e-6 || kalenica > w.kalenica + 1e-6) continue;
        const udzial = udzialPodSkosem(rozpietosc, kat, k / 10);
        if (udzial > (naj?.udzial ?? 0) + 1e-3) naj = { pelne, poddasze: true, kat, okap, kalenica, udzial };
        // Niższa ścianka kolankowa przy tym samym kącie da tylko mniej miejsca.
        break;
      }
    return naj;
  };
  return zimny() ?? cieply();
}

/** Najwięcej kondygnacji, jakie mieszczą się pod takim dachem przy typowej szerokości budynku. */
export function najwyzejZDachem(maks: number, rozpietosc: number, w: WymogiDachu, h: number, cokol: number): number {
  for (let n = Math.min(maks, 30); n >= 1; n--) if (przekroj(n, rozpietosc, w, h, cokol)) return n;
  return 1;
}

/** Ile metrów ma w planie krótszy bok prostokąta: na nim opierają się połacie. */
export const rozpietoscDachu = (rzut: Pierscien): number =>
  Math.min(odleglosc(rzut[0] as Punkt, rzut[1] as Punkt), odleglosc(rzut[1] as Punkt, rzut[2] as Punkt));

/** Kalenica: łączy środki krótszych boków prostokątnego rzutu. */
export function kalenica(rzut: Pierscien): [Punkt, Punkt] {
  const [a, b, c, d] = rzut as [Punkt, Punkt, Punkt, Punkt];
  const s = (p: Punkt, q: Punkt): Punkt => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
  return odleglosc(a, b) >= odleglosc(b, c) ? [s(d, a), s(b, c)] : [s(a, b), s(c, d)];
}

export interface Punkt3 extends Punkt {
  z: number;
}

/** Ściany dachu nad prostokątem: dwie połacie i dwa trójkąty szczytów, każda przeciwnie do ruchu wskazówek od zewnątrz. */
export function polacie(rzut: Pierscien, okap: number, szczyt: number): { polacie: Punkt3[][]; szczyty: Punkt3[][] } {
  const [a, b, c, d] = rzut.map((p) => ({ ...p, z: okap })) as [Punkt3, Punkt3, Punkt3, Punkt3];
  const [k1, k2] = kalenica(rzut).map((p) => ({ ...p, z: szczyt })) as [Punkt3, Punkt3];
  return odleglosc(a, b) >= odleglosc(b, c)
    ? {
        polacie: [
          [a, b, k2, k1],
          [c, d, k1, k2],
        ],
        szczyty: [
          [b, c, k2],
          [d, a, k1],
        ],
      }
    : {
        polacie: [
          [b, c, k2, k1],
          [d, a, k1, k2],
        ],
        szczyty: [
          [a, b, k1],
          [c, d, k2],
        ],
      };
}

/**
 * Dach jako kilka coraz węższych pudełek: słońce i przesłanianie liczymy promieniami, które znają tylko bryły
 * o pionowych ścianach. Krawędzie pudełek leżą dokładnie na połaciach, a ostatnia na kalenicy.
 */
export function stopnieDachu(rzut: Pierscien, okap: number, szczyt: number): { rzut: Obszar; wysokosc: number }[] {
  const [a, b, c, d] = rzut as [Punkt, Punkt, Punkt, Punkt];
  const wzdluzAB = odleglosc(a, b) >= odleglosc(b, c);
  const ILE = 3;
  const m = (p: Punkt, q: Punkt, t: number): Punkt => ({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
  return Array.from({ length: ILE }, (_, i) => {
    const u = (i + 1) / ILE;
    const t = Math.min(0.495, u / 2);
    return {
      wysokosc: okap + u * (szczyt - okap),
      rzut: [
        wzdluzAB
          ? [m(a, d, t), m(b, c, t), m(b, c, 1 - t), m(a, d, 1 - t)]
          : [m(a, b, t), m(a, b, 1 - t), m(d, c, 1 - t), m(d, c, t)],
      ],
    };
  });
}
