import type { Dzialka } from '../geo/dzialka.js';
import type { Obszar, Pierscien, Punkt } from '../geo/geometria.js';
import type { LosBudynkow, StanIstniejacy } from './istniejace.js';
import type { StrefaPlanu } from './strefa.js';

export type Zabudowa =
  'wielorodzinna' | 'szeregowa' | 'blizniacza' | 'jednorodzinna' | 'biurowa' | 'handlowa' | 'magazynowa';
export type Parkowanie = 'naziemne' | 'podziemne';

/** Ustalenia planu miejscowego albo decyzji WZ. Brak wartości = narzędzie przyjmie przepis lub założenie. */
export interface Ustalenia {
  /** Maksymalna nadziemna intensywność zabudowy. */
  intensywnosc?: number;
  /** Maksymalny udział powierzchni zabudowy, 0–1. */
  zabudowa?: number;
  /** Minimalny udział powierzchni biologicznie czynnej, 0–1. */
  zielen?: number;
  /** Maksymalna wysokość zabudowy [m]. */
  wysokosc?: number;
  /** Maksymalna liczba kondygnacji nadziemnych. */
  kondygnacje?: number;
  miejscNaMieszkanie?: number;
  /** Miejsca na każde 100 m² PUM (niektóre plany liczą od powierzchni). */
  miejscNa100m2?: number;
  /** Miejsca na każde 100 m² usług. */
  miejscNa100m2Uslug?: number;
  /** Litery boków, przy których plan pozwala postawić ścianę bez okien w granicy (§ 11 ust. 3 pkt 1 i 2). */
  wGranicy?: string[];
  /** Nieprzekraczalna linia zabudowy od granicy z drogą [m]. */
  liniaZabudowy?: number;
  /** Czy plan lub WZ wskazuje zabudowę śródmiejską. */
  srodmiejska?: boolean;
  /** Minimalna działka na jeden dom [m²]. */
  minDzialka?: number;
  /** Teren z rysunku planu: granice, ulice i linie zabudowy. */
  strefa?: StrefaPlanu;
  /** Dach nakazany w planie. „Dowolny” znaczy, że plan dopuszcza i płaski, i stromy; bez wartości rysujemy płaski. */
  dach?: 'plaski' | 'stromy' | 'dowolny';
  /** Dopuszczalny kąt nachylenia połaci dachu stromego [°]. */
  katDachu?: [number, number];
  /** Najwyższe położenie okapu dachu stromego nad terenem [m]. */
  okap?: number;
  /** Wysokość z dachem stromym, gdy plan podaje dla niego osobną, większą niż dla płaskiego [m]. */
  wysokoscStromy?: number;
  /** Ile kondygnacji może być pełnych, gdy ostatnia ma być w poddaszu. */
  pelneKondygnacje?: number;
  /** Na jednej działce budowlanej może stać tylko jeden dom. */
  jedenDom?: boolean;
  /** Najwęższy front nowej działki [m]. */
  minFront?: number;
  /** Najdłuższa elewacja frontowa budynku [m]. */
  maksElewacja?: number;
  /** Zakaz kondygnacji podziemnych: bez garażu pod budynkiem. */
  bezPodziemia?: boolean;
  minIntensywnosc?: number;
  minWysokosc?: number;
  minKondygnacje?: number;
}

export interface Zalozenia {
  zabudowa: Zabudowa;
  parkowanie: Parkowanie | 'auto';
  /** Średnia powierzchnia mieszkania [m²]. */
  srednieMieszkanie: number;
  /** Wysokość kondygnacji brutto [m]. */
  wysokoscKondygnacji: number;
  parterUslugowy: boolean;
  /** Najwięcej domów, ile ma stanąć na terenie; 1 = jeden dom, choćby działek było kilka. */
  ileDomow?: number;
  /** Z ilu działek ewidencyjnych składa się teren; ważne, gdy plan dopuszcza jeden dom na działce. */
  ileDzialek?: number;
  /** Czy dołączyć wariant „ile da się legalnie upchnąć” (domyślnie tak). */
  maksymalny?: boolean;
  /** Co z budynkami, które już stoją; bez wartości decyduje ich rodzaj. */
  istniejace?: LosBudynkow;
}

/** Skąd jest liczba: z planu, z przepisu, z polskich danych o budynkach albo z założenia. */
export type Pochodzenie = 'plan' | 'przepis' | 'dane' | 'założenie';
export interface Parametr {
  nazwa: string;
  wartosc: number;
  tekst: string;
  pochodzenie: Pochodzenie;
}

export interface BudynekSasiada {
  rzut: Obszar;
  wysokosc: number;
  /** Czy są w nim okna, którym nowy budynek może zabrać światło. */
  mieszkalny: boolean;
  /** Skąd wiadomo, jak wysoki jest budynek. */
  wysokoscZ: 'dane' | 'szacunek';
}

export type RodzajBudynku =
  | 'mieszkalny'
  | 'gospodarczy'
  | 'transport'
  | 'oświata'
  | 'zdrowie'
  | 'biuro'
  | 'handel'
  | 'przemysł'
  | 'magazyn'
  | 'inny';

/** Budynek, który już stoi na badanym terenie, w całości albo w części. */
export interface BudynekIstniejacy extends BudynekSasiada {
  /** Co to jest, słowami: „budynek wielorodzinny z usługami”. */
  opis: string;
  rodzaj: RodzajBudynku;
  wielorodzinny?: boolean;
  /** Numer w ewidencji budynków. */
  id?: string;
  /** Powierzchnia po obrysie: całego budynku i tego, co leży na badanym terenie [m²]. */
  powierzchnia: number;
  naTerenie: number;
  kondygnacje?: number;
  podziemne?: number;
  zabytek?: boolean;
}

export interface OsDrogi {
  linia: Punkt[];
  nazwa: string;
  /** Odległość od osi, w której nie może stać budynek [m]. */
  bufor: number;
  opis: string;
}

export interface Otoczenie {
  budynki: BudynekSasiada[];
  drogi: OsDrogi[];
}

export interface Bryla {
  rzut: Pierscien;
  kondygnacje: number;
  wysokosc: number;
  /** Głębokość traktu [m]; z niej wynika liczba klatek. */
  glebokosc: number;
  /** Liczba segmentów lub domów (poza zabudową wielorodzinną). */
  lokale?: number;
  /** Numery ścian szczytowych; ściana nr i biegnie od i-tego wierzchołka rzutu do następnego. */
  szczyty?: readonly number[];
  /** Numery ścian bez okien, bo stoją za blisko granicy. */
  slepe?: readonly number[];
  /** Poziom parteru nad terenem i wysokość jednej kondygnacji od podłogi do podłogi [m]. */
  cokol: number;
  wysokoscKondygnacji: number;
  /** Obrys ostatniej kondygnacji, gdy jest cofnięta. */
  cofnieta?: Pierscien;
  /** Plac manewrowy dla ciężarówek przy dokach. */
  plac?: Pierscien;
  /** Dach obsadzony zielenią, liczony do powierzchni biologicznie czynnej. */
  zielonyDach?: boolean;
  /** Dach stromy; `wysokosc` sięga wtedy kalenicy, a ściany kończą się na okapie. */
  dach?: DachBryly;
}

export interface DachBryly {
  /** Kąt nachylenia połaci [°] i wysokość okapu nad terenem [m]. */
  kat: number;
  okap: number;
  kalenica: [Punkt, Punkt];
  /** Ostatnia kondygnacja jest w poddaszu. */
  poddasze: boolean;
}

export interface Powierzchnie {
  /** Powierzchnia zabudowy [m²]. */
  zabudowy: number;
  /** Powierzchnia całkowita nadziemna po obrysie zewnętrznym [m²]. */
  calkowita: number;
  /** Z czego składa się różnica między powierzchnią całkowitą a PUM. */
  scianyZewnetrzne: number;
  komunikacja: number;
  pomocnicze: number;
  przegrody: number;
  /** Podłoga poddasza pod skosami, która nie liczy się do powierzchni użytkowej. */
  skosy: number;
  uslugi: number;
  pum: number;
}

export interface BilansTerenu {
  zielenGrunt: number;
  /** Zieleń na stropie garażu, już przemnożona przez 0,5. */
  zielenStrop: number;
  /** Zieleń na dachach, już przemnożona przez 0,5. */
  zielenDach: number;
  utwardzone: number;
  zabudowa: number;
}

export type Ograniczenie =
  | 'intensywność zabudowy'
  | 'powierzchnia zabudowy'
  | 'zieleń i parking'
  | 'wysokość'
  | 'odległości od granic i sąsiadów'
  | 'minimalna działka na dom'
  | 'podana liczba domów'
  | 'miejsca postojowe na terenie';

export interface Stanowiska {
  wymagane: number;
  naziemne: number;
  podziemne: number;
  dostepne: number;
}

export type StatusKontroli = 'spełnione' | 'uwaga' | 'niespełnione';
export interface Kontrola {
  nazwa: string;
  status: StatusKontroli;
  opis: string;
  podstawa: string;
}

export interface GrupaMiejsc {
  stanowiska: Pierscien[];
  manewrowa: Pierscien;
}

export interface Zagospodarowanie {
  parkingi: GrupaMiejsc[];
  dojazdy: Obszar;
  dojscia: Obszar;
  placZabaw?: Pierscien;
  rekreacja?: Pierscien;
  odpady?: Pierscien;
  garaz?: { obrys: Obszar; poziomy: number; wjazd?: Pierscien };
  drzewa: Punkt[];
}

export interface Naslonecznienie {
  /** Udział elewacji (parter, środek i ostatnie piętro) z wymaganym czasem słońca, 0–1. */
  udzial: number;
  wymaganeGodziny: number;
  /** Elewacje poniżej wymagania, opisane stroną świata. */
  slabeStrony: string[];
  /** Punkty elewacji sąsiadów, które przez nowy budynek spadają poniżej wymagania. */
  sasiedziPogorszeni: number;
  sasiedziZbadani: number;
  punkty: { x: number; y: number; godziny: number }[];
}

/** Legalny sposób na większy PUM użyty w wariancie maksymalnym. */
export interface Chwyt {
  co: string;
  podstawa: string;
  /** Co się za to płaci: jakość, koszt albo ryzyko w urzędzie. */
  haczyk: string;
}

export interface Wariant {
  id: string;
  nazwa: string;
  /** Tylko w wariancie maksymalnym. */
  chwyty?: Chwyt[];
  bryly: Bryla[];
  powierzchnie: Powierzchnie;
  mieszkania: number;
  stanowiska: Stanowiska;
  bilans: BilansTerenu;
  /** Udział powierzchni biologicznie czynnej, 0–1. */
  zielen: number;
  intensywnosc: number;
  udzialZabudowy: number;
  ogranicza: Ograniczenie;
  teren: Zagospodarowanie;
  slonce?: Naslonecznienie;
  kontrole: Kontrola[];
}

export interface Dzwignia {
  zmiana: string;
  /** O ile m² rośnie PUM, gdy tylko ten jeden parametr się zmieni. */
  pum: number;
}

export interface Chlonnosc {
  dzialka: Dzialka;
  zabudowa: Zabudowa;
  parametry: Parametr[];
  obszarZabudowy: Obszar;
  odsuniecia: { bok: string; metry: number; powod: string }[];
  warianty: Wariant[];
  dzwignie: Dzwignia[];
  uwagi: string[];
  /** To, co już stoi na działce. */
  istniejace?: StanIstniejacy;
  /** Pas przed liniami zabudowy z rysunku planu. */
  przedLinia?: Obszar;
}
