import type { Transakcja } from '../data/transakcje.js';

/**
 * Szacunek ceny, tylko na wyraźną prośbę. To przedział z cudzych transakcji, a nie wycena:
 * tej może dokonać rzeczoznawca majątkowy po obejrzeniu nieruchomości.
 */
export const CYTAT_O_CENIE =
  '„Cena to zawsze ocena subiektywna: drugiej takiej działki ani nieruchomości, w tym samym miejscu, po prostu nie ma.”';

export interface PrzedzialCeny {
  /** Ile podobnych transakcji wzięto pod uwagę. */
  ile: number;
  zaMetr: { dolny: number; srodek: number; gorny: number };
  calosc: { dolny: number; gorny: number };
}

const MIN_TRANSAKCJI = 5;

const kwantyl = (v: number[], p: number): number => {
  const s = [...v].sort((a, b) => a - b);
  const i = p * (s.length - 1);
  const a = Math.floor(i);
  return (s[a] as number) + (((s[a + 1] ?? s[a]) as number) - (s[a] as number)) * (i - a);
};

/**
 * Transakcje niezabudowanych działek podobnej wielkości (od 0,4 do 2,5 powierzchni terenu),
 * z pominięciem skrajnych pomyłek w rejestrze.
 */
export function podobne(t: Transakcja[], powierzchnia: number): Transakcja[] {
  const wielkosc = t.filter((x) => x.powierzchnia > powierzchnia * 0.4 && x.powierzchnia < powierzchnia * 2.5);
  // Cena działki z domem to głównie cena domu, więc gdy jest z czego wybierać, liczą się tylko puste.
  const puste = wielkosc.filter((x) => /niezabudowana/.test(x.opis));
  const w = puste.length >= MIN_TRANSAKCJI ? puste : wielkosc.filter((x) => !/(^|\s)zabudowana/.test(x.opis));
  if (w.length < MIN_TRANSAKCJI) return w;
  const srodek = kwantyl(
    w.map((x) => x.zaMetr),
    0.5,
  );
  return w.filter((x) => x.zaMetr > srodek / 6 && x.zaMetr < srodek * 6);
}

/** Środkowa połowa cen za metr z podobnych transakcji. Przy mniej niż pięciu nie podajemy nic. */
export function przedzialCeny(t: Transakcja[], powierzchnia: number): PrzedzialCeny | null {
  const w = podobne(t, powierzchnia);
  if (w.length < MIN_TRANSAKCJI) return null;
  const c = w.map((x) => x.zaMetr);
  const [dolny, srodek, gorny] = [0.25, 0.5, 0.75].map((p) => Math.round(kwantyl(c, p))) as [number, number, number];
  // Dwie cyfry znaczące: więcej udawałoby dokładność, której tu nie ma.
  const zaokr = (v: number) => Number(v.toPrecision(2));
  return {
    ile: w.length,
    zaMetr: { dolny, srodek, gorny },
    calosc: { dolny: zaokr(dolny * powierzchnia), gorny: zaokr(gorny * powierzchnia) },
  };
}

export interface RachunekInwestora {
  /** Powierzchnia do sprzedania [m²]. */
  powierzchnia: number;
  /** Cena sprzedaży i pełny koszt budowy na metr tej powierzchni [zł, tak samo netto albo brutto]. */
  cenaM2: number;
  kosztM2: number;
  /** Zysk jako udział w przychodach, 0–1. */
  marza: number;
}

/** Ile najwyżej można dać za grunt, żeby przy podanych liczbach zostały koszty i marża (metoda pozostałościowa). */
export function cenaGruntuDlaInwestora(r: RachunekInwestora): number {
  return Math.round(r.powierzchnia * (r.cenaM2 * (1 - r.marza) - r.kosztM2));
}
