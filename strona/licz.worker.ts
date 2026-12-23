import { type ParametryChlonnosci, policzTeren, type Teren } from '../src/licz.js';
import { type Scena, zbudujScene } from '../src/render/scena.js';

/** Liczy koncepcję w osobnym wątku, żeby strona nie zamierała. Ten sam silnik działa w rozmowie i w raporcie. */
export interface Zlecenie {
  nr: number;
  teren: Teren;
  parametry: ParametryChlonnosci;
  zrodlo?: string;
}
export interface Wynik {
  nr: number;
  scena?: Scena;
  /** Sceny pozostałych części terenu, gdy działki się nie stykają. */
  pozostale?: { nazwa: string; powierzchnia: number; uzytkowa: number; mieszkania: number }[];
  blad?: string;
  ms: number;
}

self.onmessage = (e: MessageEvent<Zlecenie>) => {
  const { nr, teren, parametry, zrodlo } = e.data;
  const start = performance.now();
  const odeslij = (w: Omit<Wynik, 'nr' | 'ms'>) =>
    self.postMessage({ nr, ms: Math.round(performance.now() - start), ...w } satisfies Wynik);
  try {
    const a = policzTeren(teren, parametry, zrodlo);
    odeslij({
      scena: zbudujScene(a),
      pozostale: a.pozostale.map((x) => {
        const w = zbudujScene(x).warianty[0];
        return {
          nazwa: x.teren.nazwa,
          powierzchnia: Math.round(x.teren.dzialka.powierzchnia),
          uzytkowa: w?.uzytkowa ?? 0,
          mieszkania: w?.mieszkania ?? 0,
        };
      }),
    });
  } catch (x) {
    odeslij({ blad: (x as Error).message });
  }
};
