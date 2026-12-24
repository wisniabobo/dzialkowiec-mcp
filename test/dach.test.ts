import { describe, expect, it } from 'vitest';
import { czytajDxf, zapiszDxf } from '../src/cad/dxf.js';
import { rysunekZeSceny } from '../src/cad/rysunek.js';
import { policzChlonnosc, type ZapytanieChlonnosci } from '../src/engine/chlonnosc.js';
import { kalenica, polacie, przekroj, stopnieDachu, type WymogiDachu, zakresKata } from '../src/engine/dach.js';
import { ocenIstniejace } from '../src/engine/istniejace.js';
import type { Bryla, BudynekIstniejacy, Ustalenia, Wariant, Zabudowa } from '../src/engine/typy.js';
import { dzialkaZObrysow } from '../src/geo/dzialka.js';
import { odleglosc, pole, prostokat, roznica } from '../src/geo/geometria.js';
import { scenaWyniku } from '../src/render/scena.js';

const W: WymogiDachu = { kat: [30, 45], okap: Number.POSITIVE_INFINITY, kalenica: 10, pelne: 9 };
const tg = (kat: number) => Math.tan((kat * Math.PI) / 180);

describe('przekrój budynku pod dachem stromym', () => {
  it('kalenica wynika z okapu, kąta i szerokości budynku', () => {
    const p = przekroj(1, 9, W, 3, 0.4);
    expect(p).toMatchObject({ pelne: 1, poddasze: false, kat: 35, udzial: 1 });
    expect(p?.kalenica).toBeCloseTo((p?.okap ?? 0) + 4.5 * tg(35), 6);
  });

  it('gdy druga kondygnacja ma być w poddaszu, pod skosami liczy się tylko część podłogi', () => {
    const p = przekroj(2, 9, { ...W, pelne: 1 }, 3, 0.4);
    expect(p).toMatchObject({ pelne: 1, poddasze: true });
    expect(p?.udzial).toBeGreaterThan(0.6);
    expect(p?.udzial).toBeLessThan(1);
    expect(p?.kalenica).toBeLessThanOrEqual(10);
  });

  it('niski okap obniża ściankę kolankową i zabiera powierzchnię', () => {
    const wysoki = przekroj(2, 9, { ...W, pelne: 1 }, 3, 0.4);
    const niski = przekroj(2, 9, { ...W, pelne: 1, okap: 4 }, 3, 0.4);
    expect(niski?.okap).toBeLessThanOrEqual(4);
    expect(niski?.udzial).toBeLessThan(wysoki?.udzial ?? 0);
  });

  it('nie obiecuje kondygnacji, która nie mieści się pod kalenicą', () => {
    expect(przekroj(3, 9, { ...W, kalenica: 8 }, 3, 0.4)).toBeNull();
    // Przy 12 m szerokości dach 45° miałby 6 m, więc program schodzi z kątem do dopuszczalnych 30°.
    const szeroki = przekroj(2, 12, { ...W, kalenica: 10.2 }, 3, 0.4);
    expect(szeroki?.kat).toBeLessThan(35);
    expect(szeroki?.kalenica).toBeLessThanOrEqual(10.2);
  });

  it('„do 35°” nie oznacza dachu 5°, a brak kąta to typowe 30–45°', () => {
    expect(zakresKata([0, 35])).toEqual([20, 35]);
    expect(zakresKata([0, 15])).toEqual([15, 15]);
    expect(zakresKata(undefined)).toEqual([30, 45]);
  });
});

describe('geometria dachu', () => {
  const rzut = prostokat(0, 0, 12, 8);
  it('kalenica biegnie wzdłuż dłuższego boku, a połacie i szczyty domykają bryłę', () => {
    const [a, b] = kalenica(rzut);
    expect(odleglosc(a, b)).toBeCloseTo(12, 6);
    expect([a.y, b.y]).toEqual([4, 4]);
    const d = polacie(rzut, 5, 9);
    expect(d.polacie).toHaveLength(2);
    expect(d.szczyty).toHaveLength(2);
    // Rzut połaci na ziemię to cały budynek.
    const plaska = d.polacie.reduce((s, q) => s + pole([q.map(({ x, y }) => ({ x, y }))]), 0);
    expect(plaska).toBeCloseTo(96, 6);
    for (const q of [...d.polacie, ...d.szczyty]) for (const p of q) expect([5, 9]).toContain(p.z);
  });

  it('do słońca liczy się coraz węższy ku górze', () => {
    const s = stopnieDachu(rzut, 5, 9);
    expect(s.at(-1)?.wysokosc).toBeCloseTo(9, 6);
    const pola = s.map((x) => pole(x.rzut));
    expect(pola).toEqual([...pola].sort((a, b) => b - a));
    expect(pola.at(-1)).toBeLessThan(2);
  });
});

const d = (szer: number, gl: number) => {
  const x = dzialkaZObrysow([prostokat(500_000, 300_000, 500_000 + szer, 300_000 + gl)]);
  for (const b of x.boki) b.sasiedztwo = b.strona === 'południe' ? 'droga' : 'niezabudowana';
  return x;
};
const licz = (
  szer: number,
  gl: number,
  zabudowa: Zabudowa,
  ustalenia: Ustalenia,
  reszta: Partial<ZapytanieChlonnosci> = {},
) => {
  const dzialka = d(szer, gl);
  const w = policzChlonnosc({
    dzialka,
    zabudowa,
    ustalenia,
    otoczenie: { budynki: [], drogi: [] },
    szerokosc: 52,
    dlugosc: 19,
    ...reszta,
  });
  return { ...w, dzialka };
};
const MPZP: Ustalenia = {
  zabudowa: 0.3,
  zielen: 0.4,
  wysokosc: 9,
  kondygnacje: 2,
  pelneKondygnacje: 1,
  dach: 'stromy',
  katDachu: [30, 45],
  miejscNaMieszkanie: 2,
};
const pierwszy = (w: { warianty: Wariant[] }): Wariant => {
  const [v] = w.warianty;
  if (!v) throw new Error('brak wariantu');
  return v;
};
const bryla = (v: Wariant): Bryla => v.bryly[0] as Bryla;

describe('dom zgodny z planem, który każe mieć poddasze i dach 30–45°', () => {
  const w = licz(25, 40, 'jednorodzinna', MPZP);
  const v = pierwszy(w);
  it('ma jedno pełne piętro, poddasze i kalenicę w granicy wysokości', () => {
    const b = bryla(v);
    expect(b.kondygnacje).toBe(2);
    expect(b.dach).toMatchObject({ poddasze: true });
    expect(b.dach?.kat).toBeGreaterThanOrEqual(30);
    expect(b.dach?.kat).toBeLessThanOrEqual(45);
    expect(b.wysokosc).toBeLessThanOrEqual(9.001);
    // Wysokość budynku to kalenica, wyraźnie nad okapem.
    expect(b.wysokosc - (b.dach?.okap ?? 99)).toBeGreaterThan(2);
    expect(v.kontrole.filter((k) => k.status === 'niespełnione')).toEqual([]);
  });

  it('powierzchnia pod skosami jest policzona mniejsza niż na pełnym piętrze', () => {
    const plaski = pierwszy(licz(25, 40, 'jednorodzinna', { ...MPZP, dach: 'plaski', pelneKondygnacje: 2 }));
    expect(v.powierzchnie.pum / v.powierzchnie.calkowita).toBeLessThan(
      plaski.powierzchnie.pum / plaski.powierzchnie.calkowita,
    );
  });

  it('„II kondygnacje, a przy dachu stromym III w poddaszu”: liczy oba dachy, a płaskiemu nie dodaje piętra', () => {
    // Na wąskiej działce typowy dom nie mieści się w dwóch kondygnacjach, więc liczy się każde piętro.
    const oba = licz(16, 26, 'jednorodzinna', {
      ...MPZP,
      dach: 'dowolny',
      wysokosc: 9,
      wysokoscStromy: 11,
      kondygnacje: 3,
      pelneKondygnacje: 2,
    });
    const strome = oba.warianty.filter((x) => bryla(x).dach);
    const plaskie = oba.warianty.filter((x) => !bryla(x).dach);
    expect(strome.length).toBeGreaterThan(0);
    expect(plaskie.length).toBeGreaterThan(0);
    expect(Math.max(...plaskie.map((x) => bryla(x).kondygnacje))).toBe(2);
    expect(Math.max(...strome.map((x) => bryla(x).kondygnacje))).toBe(3);
    expect(pierwszy(oba).nazwa).toContain('dach stromy');
  });

  it('przy tej samej powierzchni pokazuje oba dachy, gdy plan podaje kąt stromego', () => {
    const u: Ustalenia = { ...MPZP, dach: 'dowolny', pelneKondygnacje: undefined, wysokoscStromy: 10 };
    const dachy = (x: Ustalenia) => licz(25, 40, 'jednorodzinna', x).warianty.map((v) => !!bryla(v).dach);
    expect(new Set(dachy(u))).toEqual(new Set([true, false]));
    expect(new Set(dachy({ ...u, katDachu: undefined }))).toEqual(new Set([false]));
  });

  it('dach płaski z planu zostaje płaski', () => {
    for (const x of licz(25, 40, 'jednorodzinna', { ...MPZP, dach: 'plaski', pelneKondygnacje: 2 }).warianty)
      for (const b of x.bryly) expect(b.dach).toBeUndefined();
  });
});

describe('najmniejsza intensywność z planu', () => {
  const u: Ustalenia = { ...MPZP, minIntensywnosc: 0.2 };
  it('na dużej działce rysuje dom większy od typowego i mówi dlaczego', () => {
    const w = licz(28, 38, 'jednorodzinna', u, { zalozenia: { ileDomow: 1 } });
    const v = pierwszy(w);
    expect(v.intensywnosc).toBeGreaterThanOrEqual(0.1995);
    expect(v.kontrole.filter((k) => k.status === 'niespełnione')).toEqual([]);
    expect(w.uwagi[0]).toContain('co najmniej 0,2');
  });
  it('wielkość podana przez człowieka zostaje, a niezgodność jest zgłoszona', () => {
    const w = licz(28, 38, 'jednorodzinna', u, { zalozenia: { ileDomow: 1, srednieMieszkanie: 110 } });
    expect(pierwszy(w).powierzchnie.pum).toBeLessThan(125);
    expect(pierwszy(w).kontrole.some((k) => k.status === 'niespełnione')).toBe(true);
  });
});

describe('szereg na płytkiej działce', () => {
  it('stoi głębiej, a auta wjeżdżają przed domy wprost z ulicy', () => {
    const w = licz(53, 21, 'szeregowa', { zabudowa: 0.4, zielen: 0.3, kondygnacje: 3, miejscNaMieszkanie: 2 });
    const v = pierwszy(w);
    expect(v.mieszkania).toBeGreaterThanOrEqual(5);
    expect(v.teren.parkingi.flatMap((p) => p.stanowiska)).toHaveLength(2 * v.mieszkania);
    expect(v.kontrole.filter((k) => k.status === 'niespełnione')).toEqual([]);
    expect(w.uwagi[0]).toContain('Działka jest płytka');
    // Miejsca nie wychodzą poza działkę.
    for (const p of v.teren.parkingi) expect(pole(roznica([p.manewrowa], w.dzialka.obrys))).toBeLessThan(0.1);
  });
  it('na zwykłej działce nic się nie zmienia: szereg 11 m', () => {
    const v = pierwszy(
      licz(53, 28, 'szeregowa', { zabudowa: 0.4, zielen: 0.3, kondygnacje: 3, miejscNaMieszkanie: 2 }),
    );
    expect(pole([bryla(v).rzut]) / 39).toBeCloseTo(11, 1);
  });
});

describe('jeden dom na działce', () => {
  const u: Ustalenia = { ...MPZP, jedenDom: true, minDzialka: 800 };
  it('bez podziału działki stoi jeden dom, a po podziale tyle, ile wyjdzie działek', () => {
    const w = licz(60, 45, 'jednorodzinna', u);
    const bez = w.warianty.find((x) => /bez podziału/i.test(x.nazwa));
    const po = w.warianty.find((x) => /po podziale/i.test(x.nazwa));
    expect(bez?.mieszkania).toBe(1);
    expect(po?.mieszkania).toBeGreaterThan(1);
    expect(po?.mieszkania).toBeLessThanOrEqual(3);
  });

  it('dom, który już stoi i zostaje, jest tym jednym domem', () => {
    const dzialka = d(20, 40);
    const rzut = [
      prostokat(500_005, 300_006, 500_014, 300_015).map((p) => ({
        x: p.x - dzialka.poczatek.x,
        y: p.y - dzialka.poczatek.y,
      })),
    ];
    const dom: BudynekIstniejacy = {
      rzut,
      wysokosc: 7,
      wysokoscZ: 'dane',
      mieszkalny: true,
      rodzaj: 'mieszkalny',
      opis: 'budynek mieszkalny',
      kondygnacje: 2,
      powierzchnia: pole(rzut),
      naTerenie: pole(rzut),
    };
    expect(ocenIstniejace([dom], dzialka, 'zostaja')?.zostaje.domy).toBe(1);
    const w = licz(
      20,
      40,
      'jednorodzinna',
      { ...u, minDzialka: 700 },
      { istniejace: [dom], zalozenia: { istniejace: 'zostaja' } },
    );
    expect(w.warianty.find((x) => /bez podziału/i.test(x.nazwa))).toBeUndefined();
    for (const x of w.warianty) expect(x.mieszkania).toBeLessThanOrEqual(1);
  });
});

describe('dach w modelu i na rysunku CAD', () => {
  const w = licz(25, 40, 'jednorodzinna', MPZP);
  const s = scenaWyniku(w, { nazwa: 'próba', miejsce: '', id: 'x', dzialka: w.dzialka } as never);
  it('scena 3D zna okap i kalenicę', () => {
    const b = s.warianty[0]?.bryly[0];
    expect(b?.d?.k).toBeGreaterThan(b?.d?.o ?? 99);
    expect(b?.d?.p).toBeTruthy();
  });

  it('w DXF połacie są ścianami 3D na warstwie DACH', () => {
    const r = czytajDxf(zapiszDxf(rysunekZeSceny(s)));
    expect(r.warstwy.map((x) => x.nazwa)).toContain('DACH');
    const dxf = Buffer.from(zapiszDxf(rysunekZeSceny(s))).toString('latin1');
    expect(dxf.match(/3DFACE/g)?.length).toBeGreaterThanOrEqual(4);
  });
});
