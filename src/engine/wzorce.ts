import WZORCE from './wzorce.json' with { type: 'json' };

/**
 * To, czego narzędzie nauczyło się z polskich rejestrów (skrypty w katalogu `nauka`):
 * jakie mieszkania się buduje, jak duże są bloki i ile trwa wydanie pozwolenia.
 */
export { WZORCE };

type Trojka = [number, number, number];
type Piatka = [number, number, number, number, number];
const MIESZKANIA = WZORCE.mieszkanie.powiaty as unknown as Record<string, Piatka>;
const CZASY = WZORCE.pozwolenie as unknown as Record<'blok' | 'dom', { kraj: Trojka; powiaty: Record<string, Trojka> }>;

const powiat = (idDzialki: string | undefined): string => (idDzialki ?? '').slice(0, 4);
const tysiace = (n: number) => n.toLocaleString('pl-PL').replace(/[\u00a0\u202f]/g, ' ');

/** Średnie i małe nowe mieszkanie w powiecie działki; gdy powiat ma za mało transakcji, dane z całego kraju. */
export function mieszkaniaWPowiecie(idDzialki?: string): { srednie: number; male: number; opis: string } {
  const p = MIESZKANIA[powiat(idDzialki)];
  return p && p[0] >= 200
    ? { srednie: p[1], male: p[2], opis: `średnia z ${tysiace(p[0])} nowych mieszkań w powiecie` }
    : {
        srednie: WZORCE.mieszkanie.srednia,
        male: WZORCE.mieszkanie.kwantyle[1] as number,
        opis: `średnia z ${tysiace(WZORCE.zrodla.noweMieszkania)} nowych mieszkań w Polsce`,
      };
}

export interface CzasPozwolenia {
  decyzji: number;
  mediana: number;
  /** Co czwarta decyzja trwa dłużej niż tyle dni. */
  dlugo: number;
  /** Czy dane są z powiatu działki, czy z całego kraju. */
  lokalne: boolean;
}

/** Ile dni mija od wniosku do pozwolenia na budowę (rejestr GUNB, ostatnie 3 lata). */
export function czasPozwolenia(idDzialki: string | undefined, rodzaj: 'blok' | 'dom'): CzasPozwolenia {
  const c = CZASY[rodzaj];
  const p = c.powiaty[powiat(idDzialki)];
  const [decyzji, mediana, dlugo] = p ?? c.kraj;
  return { decyzji, mediana, dlugo, lokalne: !!p };
}
