import { przepis } from './zrodla.js';

/**
 * Liczby z warunków technicznych (Dz.U. 2026 poz. 1579, obowiązują od 1 grudnia 2026 r.).
 * Funkcje zwracają same wartości. Podstawę prawną trzyma `PODSTAWY`.
 */

/** Blok „wysoki” w rozumieniu § 11: wielorodzinny ponad 4 kondygnacje nadziemne. */
export const czyPonadCztery = (kondygnacje: number, wielorodzinny: boolean) => wielorodzinny && kondygnacje > 4;

/** § 11 ust. 1 i 2: minimalna odległość ściany od granicy działki [m]. */
export function odlegloscOdGranicy(p: { kondygnacje: number; wielorodzinny: boolean; okna: boolean }): number {
  const wysoki = czyPonadCztery(p.kondygnacje, p.wielorodzinny);
  if (p.okna) return wysoki ? 5 : 4;
  return wysoki ? 4 : 3;
}

/** § 16 ust. 1 pkt 1: miejsce postojowe od okna i placu zabaw [m]. */
export const parkingOdOkna = (miejsc: number) => (miejsc <= 10 ? 7 : 10);

/** § 16 ust. 2 pkt 1: miejsce postojowe od granicy działki [m]. */
export const parkingOdGranicy = (miejsc: number) => (miejsc <= 10 ? 3 : 6);

/** § 18: wymiary stanowiska i drogi manewrowej przy parkowaniu prostopadłym [m]. */
export const STANOWISKO = { szerokosc: 2.5, dlugosc: 5, manewrowa: 5, szerokoscNiepelnosprawni: 3.6 } as const;

/** § 17: udział miejsc dla osób niepełnosprawnych, które mogą stać przy oknach (co najmniej 1). */
export const UDZIAL_MIEJSC_DOSTEPNYCH = 0.06;

/** § 13: szerokość dojazdu do działki [m]. */
export const DOJAZD = { jednokierunkowy: 3, dwukierunkowy: 5, istniejacyDlaJednorodzinnego: 3 } as const;

/** § 20: miejsce na odpady [m]. */
export const ODPADY = { odOkna: 10, odGranicy: 3, odPlacuZabaw: 10, maksDojscie: 80 } as const;

/** § 32: minimalna powierzchnia biologicznie czynna, gdy plan ani WZ nie mówią inaczej. */
export const minimalnaZielen = (srodmiejska: boolean) => (srodmiejska ? 0.2 : 0.3);

/** § 33 ust. 1 i 8: wymagana powierzchnia placu zabaw [m²]. */
export function placZabaw(mieszkan: number): number {
  if (mieszkan <= 20) return 0;
  if (mieszkan <= 50) return mieszkan;
  if (mieszkan <= 100) return 50;
  if (mieszkan <= 300) return 0.5 * mieszkan;
  return 200;
}

/** § 34 i § 35: plac zabaw i miejsce rekreacyjne od okien oraz linii rozgraniczających drogę [m]. */
export const PLAC_ZABAW_ODLEGLOSC = 10;
export const REKREACJA_ODLEGLOSC = 6;

/** § 49: winda w budynku wielorodzinnym od trzech kondygnacji. */
export const czyWinda = (kondygnacje: number) => kondygnacje >= 3;

/** § 56: nasłonecznienie w dniu równonocy, w oknie ±5 h od górowania Słońca. */
export const NASLONECZNIENIE = { godziny: 3, godzinySrodmiejska: 1.5, oknoGodzin: 5, minKatDoSciany: 12 } as const;

/** § 12: przesłanianie. Powyżej 35 m wysokości wystarcza odległość 35 m. */
export const PRZESLANIANIE = { katWolny: 60, katOdLica: 30, maksOdleglosc: 35, parapet: 0.85 } as const;

/** § 67 i § 88: wysokość mieszkania w świetle [m] i minimalna powierzchnia [m²]. */
export const MIESZKANIE = { wysokosc: 2.5, minPowierzchnia: 25 } as const;

/** § 96: pomieszczenie na rowery i wózki w budynku wielorodzinnym [m²]. */
export const ROWEROWNIA = 15;

/**
 * § 283: odległość między budynkami mieszkalnymi oraz od lasu [m]. Ściana w granicy działki jest ścianą oddzielenia
 * przeciwpożarowego (§ 284 ust. 3), więc od budynku, który w niej stoi, zostaje połowa pasa przy ścianach bocznych
 * (§ 283 ust. 12).
 */
export const POZAR = { miedzyBudynkami: 8, odLasu: 12, odNiezabudowanej: 4, odStojacegoWGranicy: 4 } as const;

/**
 * Hala produkcyjna lub magazynowa: 30 m od cudzego budynku mieszkalnego przy zabudowie ponad 1000 m² (§ 11 ust. 9)
 * i 15 m od innych budynków przy obciążeniu ogniowym do 4000 MJ/m² (§ 283 ust. 1) [m].
 */
export const HALA = { odMieszkan: 30, odInnych: 15 } as const;

/** Bok kwadratu, od którego zależy prawo do budowy przy granicy (§ 11 ust. 3 pkt 3 lit. a) [m]. */
export const KWADRAT_WASKIEJ_DZIALKI = 16;

export const PODSTAWY = {
  granica: przepis('WT', '§ 11 ust. 1–2'),
  granicaDroga: przepis('WT', '§ 11 ust. 7'),
  waskaDzialka: przepis('WT', '§ 11 ust. 3 pkt 3'),
  wGranicy: przepis('WT', '§ 11 ust. 3 pkt 1–2'),
  przySasiedzie: przepis('WT', '§ 11 ust. 3 pkt 2 i § 284 ust. 3'),
  przeslanianie: przepis('WT', '§ 12'),
  dojazd: przepis('WT', '§ 13'),
  parking: przepis('WT', '§ 16'),
  stanowisko: przepis('WT', '§ 18'),
  odpady: przepis('WT', '§ 20'),
  zielen: przepis('WT', '§ 32'),
  placZabaw: przepis('WT', '§ 33–34'),
  rekreacja: przepis('WT', '§ 35'),
  winda: przepis('WT', '§ 49'),
  naslonecznienie: przepis('WT', '§ 56'),
  rowerownia: przepis('WT', '§ 96'),
  pozar: przepis('WT', '§ 283–285'),
  hala: przepis('WT', '§ 11 ust. 9'),
  las: przepis('WT', '§ 283 ust. 8'),
  drogaPubliczna: przepis('DROGI', 'art. 43'),
  schronienie: przepis('OCHRONA', 'art. 94'),
  powierzchniaUzytkowa: przepis('PROJEKT', '§ 20 ust. 1 pkt 4 lit. b'),
} as const;

export type KategoriaDrogi = 'autostrada' | 'ekspresowa' | 'krajowa' | 'wojewodzka' | 'powiatowa' | 'gminna';

/** Art. 43 u.d.p.: odległość obiektu od zewnętrznej krawędzi jezdni [m]. */
export function odlegloscOdJezdni(kategoria: KategoriaDrogi, terenZabudowy: boolean): number {
  const tabela: Record<KategoriaDrogi, [number, number]> = {
    autostrada: [30, 50],
    ekspresowa: [20, 40],
    krajowa: [10, 25],
    wojewodzka: [8, 20],
    powiatowa: [8, 20],
    gminna: [6, 15],
  };
  return tabela[kategoria][terenZabudowy ? 0 : 1];
}
