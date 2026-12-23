import { KONFIG } from '../config.js';
import { DOKLADNOSC_CALOSCI, DOKLADNOSC_DOMOW } from '../engine/pum.js';
import { czyUzytkowa } from '../engine/rodzaje.js';
import type { Zabudowa } from '../engine/typy.js';
import { WZORCE } from '../engine/wzorce.js';

export const SPRAWDZ = 'Przed decyzją sprawdź ostateczne dane w urzędzie i u architekta.';
/** Podpis pod wynikami. Wzmiankę o AI można wyłączyć, prośby o sprawdzenie danych nie. */
export const zastrzezenie = (ai: boolean = KONFIG.stopkaAi): string =>
  ai
    ? `Opracowanie automatyczne, przygotowane z pomocą AI. ${SPRAWDZ}`
    : `Koncepcja wstępna, policzona z publicznych rejestrów. ${SPRAWDZ}`;

/** Liczba po polsku ze zwykłą spacją (twarda spacja kosztuje model dodatkowe tokeny). */
export const pl = (v: number, m = 0): string =>
  v.toLocaleString('pl-PL', { maximumFractionDigits: m }).replace(/[\u00a0\u202f]/g, ' ');
export const proc = (v: number): string => `${pl(v * 100)}%`;

/** Ile naprawdę myli się model: zmierzone na polskich budynkach, a nie „mniej więcej”. */
export const dokladnosc = (zabudowa: Zabudowa): string =>
  czyUzytkowa(zabudowa)
    ? `Powierzchnia najmu: model daje tyle z metra budynku, ile środkowa połowa z ${pl(WZORCE.uzytkowe[zabudowa as 'biurowa'].sztuk)} polskich budynków tego rodzaju. Błędu dla konkretnego projektu nie zmierzono.`
    : zabudowa !== 'wielorodzinna'
      ? `Dokładność: na ${pl(DOKLADNOSC_DOMOW.budynkow)} nowych polskich domów model myli się zwykle o ${proc(DOKLADNOSC_DOMOW.typowyBlad)}, a w 2 na 3 przypadki o mniej niż ${proc(DOKLADNOSC_DOMOW.dwieTrzecie)}.`
      : `Dokładność: na ${DOKLADNOSC_CALOSCI.dzialek} działkach, na których stoją prawdziwe bloki, wynik różnił się od zbudowanego PUM zwykle o ${proc(DOKLADNOSC_CALOSCI.typowyBlad)}, a w 2 na 3 przypadki najwyżej o ${proc(DOKLADNOSC_CALOSCI.dwieTrzecie)}.`;
