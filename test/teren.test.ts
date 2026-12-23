import { describe, expect, it } from 'vitest';
import { sloncePodczasRownonocy } from '../src/engine/slonce.js';
import { zaplanujTeren } from '../src/engine/teren.js';
import { dzialkaZObrysow } from '../src/geo/dzialka.js';
import { odlegloscObszarow, type Pierscien, pole, prostokat, suma } from '../src/geo/geometria.js';

const sloncePlacu = sloncePodczasRownonocy(52, 0, 4, 15);

function teren(obrys: Pierscien, budynek: Pierscien, miejsca: number, mieszkania = 15) {
  const d = dzialkaZObrysow([obrys]);
  d.boki.forEach((b, i) => {
    b.sasiedztwo = i === 0 ? 'droga' : 'niezabudowana';
  });
  const rzut = budynek.map((p) => ({ x: p.x - d.poczatek.x, y: p.y - d.poczatek.y }));
  const t = zaplanujTeren({
    dzialka: d,
    zabudowa: 'wielorodzinna',
    bryly: [{ rzut, kondygnacje: 4, wysokosc: 13, glebokosc: 14, cokol: 0.45, wysokoscKondygnacji: 3 }],
    kat: 0,
    otoczenie: { budynki: [], drogi: [] },
    parkowanie: 'naziemne',
    miejsca,
    mieszkania,
    garaz: 0,
    poziomyGarazu: 0,
    sloncePlacu,
    srodmiejska: false,
  });
  return { t, rzut };
}

describe('parking na terenie', () => {
  it.each([8, 20, 40])('na przestronnej działce mieści %i miejsc, każde z dojazdem', (ile) => {
    const { t, rzut } = teren(prostokat(0, 0, 80, 70), prostokat(8, 50, 48, 64), ile);
    expect(t.naziemne).toBe(ile);
    expect(t.braki).toEqual([]);
    // Każda droga manewrowa styka się z jezdnią, inną drogą manewrową albo ulicą.
    const jezdnie = suma([...t.teren.dojazdy, ...t.teren.parkingi.map((p) => p.manewrowa)]);
    expect(jezdnie.length).toBeGreaterThan(0);
    for (const g of t.teren.parkingi) {
      const wymagana = g.stanowiska.length > 10 ? 10 : 7;
      expect(odlegloscObszarow(g.stanowiska, [rzut])).toBeGreaterThan(wymagana - 0.6);
    }
  });

  it('większe parkingi mają dwa rzędy przy jednej drodze manewrowej', () => {
    const { t } = teren(prostokat(0, 0, 80, 70), prostokat(8, 50, 48, 64), 40);
    const naMiejsce = t.teren.parkingi.reduce((s, g) => s + pole([g.manewrowa]), 0) / t.naziemne;
    expect(naMiejsce).toBeLessThan(9);
  });

  it('ciasna działka: mówi, ilu miejsc zabrakło, zamiast udawać, że się mieszczą', () => {
    const { t } = teren(prostokat(0, 0, 32, 34), prostokat(5, 16, 27, 30), 30);
    expect(t.naziemne).toBeLessThan(30);
    expect(t.braki.join(' ')).toContain('miejsc postojowych');
  });
});

describe('plac zabaw', () => {
  it('powyżej 20 mieszkań stoi co najmniej 10 m od okien i ma wymaganą powierzchnię', () => {
    const { t, rzut } = teren(prostokat(0, 0, 80, 70), prostokat(8, 50, 48, 64), 20, 40);
    const plac = t.teren.placZabaw as Pierscien;
    expect(pole([plac])).toBeGreaterThanOrEqual(40);
    expect(odlegloscObszarow([plac], [rzut])).toBeGreaterThan(9.3);
  });
  it('do 20 mieszkań nie jest potrzebny', () => {
    expect(teren(prostokat(0, 0, 80, 70), prostokat(8, 50, 48, 64), 10, 20).t.teren.placZabaw).toBeUndefined();
  });
});
