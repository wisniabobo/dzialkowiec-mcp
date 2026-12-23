import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Blok, policzBlok, type TerenBloku } from '../nauka/bloki.js';
import { DOKLADNOSC_CALOSCI, uzytkowa } from '../src/engine/pum.js';

const plik = (nazwa: string) => readFileSync(new URL(`../nauka/${nazwa}`, import.meta.url), 'utf8');
const wiersze = plik('porownanie.csv')
  .trim()
  .split('\n')
  .slice(1)
  .map((l) => l.split(';'))
  .map((p) => ({ dzialka: p[0] as string, pum: Number(p[6]), wynik: Number(p[7]) }));
const kwantyl = (t: number[], q: number) => [...t].sort((a, b) => a - b)[Math.round(q * (t.length - 1))] as number;

describe('porównanie z prawdziwymi blokami', () => {
  it('dokładność podawana użytkownikowi zgadza się z zapisanymi wynikami', () => {
    const bledy = wiersze.map((w) => Math.abs(w.wynik / w.pum - 1));
    expect(wiersze).toHaveLength(DOKLADNOSC_CALOSCI.dzialek);
    expect(kwantyl(bledy, 0.5)).toBeLessThanOrEqual(DOKLADNOSC_CALOSCI.typowyBlad);
    expect(kwantyl(bledy, 2 / 3)).toBeLessThanOrEqual(DOKLADNOSC_CALOSCI.dwieTrzecie + 0.005);
  });

  // Gdy ten test nie przechodzi po zmianie w silniku, powtórz npm run porownanie i npm run przyklad.
  const przypadki = (JSON.parse(plik('przyklad.json')) as { blok: Blok; teren: TerenBloku }[]).filter(
    (_, i) => i % 3 === 0,
  );
  it.each(przypadki.map((p) => [p.blok.dzialka, p] as const))('%s liczy się tak jak w zapisanych wynikach', (id, p) => {
    const w = policzBlok(p.blok, p.teren);
    if ('odpada' in w) throw new Error(w.odpada);
    const najwiecej = Math.max(...w.wynik.warianty.filter((v) => v.id !== 'MAKS').map((v) => uzytkowa(v.powierzchnie)));
    const zapisany = wiersze.find((x) => x.dzialka === id)?.wynik ?? 0;
    expect(Math.abs(najwiecej / zapisany - 1)).toBeLessThan(0.02);
    for (const v of w.wynik.warianty)
      expect(v.kontrole.find((k) => k.nazwa === 'Odległość od granic')?.status, v.id).toBe('spełnione');
  });
});
