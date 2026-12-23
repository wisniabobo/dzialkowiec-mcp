import type { Zabudowa } from './typy.js';

/** Czym różnią się rodzaje zabudowy z punktu widzenia obliczeń. Wartości to założenia, gdy plan milczy. */
export interface Rodzaj {
  /** Budynek można skrócić o dowolny odcinek; domy ubywają po sztuce. */
  ciagly: boolean;
  /** Mieszkania i domy: obowiązuje nasłonecznienie, a parking trzeba odsunąć od okien. */
  mieszkalny: boolean;
  /** Czy ma sens garaż podziemny. */
  garaz: boolean;
  /** Powierzchnia, którą się sprzedaje albo wynajmuje: pełna nazwa i skrót do tabel. */
  powierzchnia: string;
  skrot: string;
  wysokoscKondygnacji: number;
  kondygnacje: number;
  maksKondygnacji: number;
  zielen: number;
  /** Miejsca na mieszkanie, dom albo 100 m² powierzchni użytkowej. */
  miejsc: number;
  /** Głębokość placu manewrowego przy dokach [m]. */
  plac: number;
  /** Głębokości budynku, które warto sprawdzić, i skrajne długości [m]. */
  trakty: readonly number[];
  minDlugosc: number;
  maksDlugosc: number;
}

const MIESZKANIOWY = { mieszkalny: true, wysokoscKondygnacji: 3, zielen: 0.4, plac: 0, trakty: [] };
const DOMY = {
  ...MIESZKANIOWY,
  ciagly: false,
  garaz: false,
  powierzchnia: 'powierzchnia użytkowa',
  skrot: 'Pow. użytkowa',
  kondygnacje: 2,
  maksKondygnacji: 3,
  miejsc: 2,
  minDlugosc: 0,
  maksDlugosc: 0,
};
const UZYTKOWY = {
  ciagly: true,
  mieszkalny: false,
  zielen: 0.2,
  powierzchnia: 'powierzchnia najmu',
  skrot: 'Pow. najmu',
};

/** Wymiary biurowców, sklepów i hal: środek tego, co stoi w Polsce (BDOT10k, src/engine/wzorce.json). */
export const RODZAJE: Record<Zabudowa, Rodzaj> = {
  wielorodzinna: {
    ...MIESZKANIOWY,
    ciagly: true,
    garaz: true,
    powierzchnia: 'PUM',
    skrot: 'PUM',
    kondygnacje: 4,
    maksKondygnacji: Infinity,
    miejsc: 1.5,
    minDlugosc: 14,
    maksDlugosc: 66,
  },
  szeregowa: DOMY,
  blizniacza: DOMY,
  jednorodzinna: DOMY,
  biurowa: {
    ...UZYTKOWY,
    garaz: true,
    wysokoscKondygnacji: 3.6,
    kondygnacje: 4,
    maksKondygnacji: Infinity,
    miejsc: 2,
    plac: 0,
    trakty: [14, 16.5, 19, 22],
    minDlugosc: 18,
    maksDlugosc: 80,
  },
  handlowa: {
    ...UZYTKOWY,
    garaz: false,
    wysokoscKondygnacji: 5.5,
    kondygnacje: 1,
    maksKondygnacji: 1,
    miejsc: 3.5,
    plac: 0,
    trakty: [16, 22, 30, 40],
    minDlugosc: 16,
    maksDlugosc: 90,
  },
  magazynowa: {
    ...UZYTKOWY,
    garaz: false,
    wysokoscKondygnacji: 11,
    kondygnacje: 1,
    maksKondygnacji: 1,
    miejsc: 0.5,
    plac: 35,
    trakty: [18, 24, 36, 48, 60, 72, 96],
    minDlugosc: 24,
    maksDlugosc: 240,
  },
};

export const czyUzytkowa = (z: Zabudowa): boolean => !RODZAJE[z].mieszkalny;
export const czyDomy = (z: Zabudowa): boolean => !RODZAJE[z].ciagly;
