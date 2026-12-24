/**
 * Akty prawne, na których opierają się obliczenia.
 * Każda liczba w kodzie, która wynika z przepisu, ma tu swoje źródło.
 * Stan sprawdzony w Dzienniku Ustaw (API ELI) 23 grudnia 2026 r.
 */
export const STAN_PRAWNY = '2026-12-23';

export interface Akt {
  skrot: string;
  tytul: string;
  dziennik: string;
  url: string;
}

const eli = (rok: number, poz: number) => `https://eli.gov.pl/eli/DU/${rok}/${poz}/ogl`;

export const AKTY = {
  WT: {
    skrot: 'WT 2026',
    tytul:
      'Rozporządzenie z 20 listopada 2026 r. w sprawie warunków technicznych, jakim powinny odpowiadać budynki i ich usytuowanie',
    dziennik: 'Dz.U. 2026 poz. 1579',
    url: eli(2026, 1579),
  },
  UPZP: {
    skrot: 'u.p.z.p.',
    tytul: 'Ustawa z 27 marca 2003 r. o planowaniu i zagospodarowaniu przestrzennym',
    dziennik: 'Dz.U. 2026 poz. 538 (zm. poz. 781)',
    url: eli(2026, 538),
  },
  UPZP_2023: {
    skrot: 'nowela u.p.z.p. z 2023 r.',
    tytul: 'Ustawa z 7 lipca 2023 r. o zmianie ustawy o planowaniu i zagospodarowaniu przestrzennym',
    dziennik: 'Dz.U. 2023 poz. 1688 (zm. 2026 poz. 781)',
    url: eli(2023, 1688),
  },
  DROGI: {
    skrot: 'u.d.p.',
    tytul: 'Ustawa z 21 marca 1985 r. o drogach publicznych',
    dziennik: 'Dz.U. 2025 poz. 889',
    url: eli(2025, 889),
  },
  PB: {
    skrot: 'Prawo budowlane',
    tytul: 'Ustawa z 7 lipca 1994 r. – Prawo budowlane',
    dziennik: 'Dz.U. 2026 poz. 524',
    url: eli(2026, 524),
  },
  WODNE: {
    skrot: 'Prawo wodne',
    tytul: 'Ustawa z 20 lipca 2017 r. – Prawo wodne',
    dziennik: 'Dz.U. 2026 poz. 1335',
    url: eli(2026, 1335),
  },
  KOLEJ: {
    skrot: 'u.t.k.',
    tytul: 'Ustawa z 28 marca 2003 r. o transporcie kolejowym',
    dziennik: 'Dz.U. 2026 poz. 1324',
    url: eli(2026, 1324),
  },
  CMENTARZE: {
    skrot: 'rozp. cmentarne',
    tytul: 'Rozporządzenie z 25 sierpnia 1959 r. – jakie tereny są odpowiednie na cmentarze',
    dziennik: 'Dz.U. 1959 nr 52 poz. 315',
    url: eli(1959, 315),
  },
  GRUNTY: {
    skrot: 'u.o.g.r.l.',
    tytul: 'Ustawa z 3 lutego 1995 r. o ochronie gruntów rolnych i leśnych',
    dziennik: 'Dz.U. 2024 poz. 82',
    url: eli(2024, 82),
  },
  KUR: {
    skrot: 'u.k.u.r.',
    tytul: 'Ustawa z 11 kwietnia 2003 r. o kształtowaniu ustroju rolnego',
    dziennik: 'Dz.U. 2026 poz. 941',
    url: eli(2026, 941),
  },
  OOS: {
    skrot: 'rozp. OOŚ',
    tytul: 'Rozporządzenie z 10 września 2019 r. – przedsięwzięcia mogące znacząco oddziaływać na środowisko',
    dziennik: 'Dz.U. 2019 poz. 1839 (zm. 2023 poz. 1724)',
    url: eli(2019, 1839),
  },
  PROJEKT: {
    skrot: 'rozp. o projekcie budowlanym',
    tytul: 'Rozporządzenie z 11 września 2020 r. – zakres i forma projektu budowlanego',
    dziennik: 'Dz.U. 2022 poz. 1679',
    url: eli(2022, 1679),
  },
  WZ: {
    skrot: 'rozp. WZ',
    tytul: 'Rozporządzenie z 15 lipca 2024 r. – sposób ustalania wymagań dla nowej zabudowy bez planu miejscowego',
    dziennik: 'Dz.U. 2024 poz. 1116',
    url: eli(2024, 1116),
  },
  NIERUCHOMOSCI: {
    skrot: 'u.g.n.',
    tytul: 'Ustawa z 21 sierpnia 1997 r. o gospodarce nieruchomościami',
    dziennik: 'Dz.U. 2026 poz. 399 (zm. poz. 912)',
    url: eli(2026, 399),
  },
  KW: {
    skrot: 'u.k.w.h.',
    tytul: 'Ustawa z 6 lipca 1982 r. o księgach wieczystych i hipotece',
    dziennik: 'Dz.U. 2026 poz. 1066',
    url: eli(2026, 1066),
  },
  OCHRONA: {
    skrot: 'ustawa o ochronie ludności',
    tytul: 'Ustawa z 5 grudnia 2024 r. o ochronie ludności i obronie cywilnej',
    dziennik: 'Dz.U. 2024 poz. 1907',
    url: eli(2024, 1907),
  },
} as const satisfies Record<string, Akt>;

export type AktId = keyof typeof AKTY;

/** Zwięzły przypis, np. „WT 2026 § 11 ust. 2”. */
export const przepis = (akt: AktId, jednostka: string): string => `${AKTY[akt].skrot} ${jednostka}`;
