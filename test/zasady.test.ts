import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { limityZTekstu, type OdczytanaZasada } from '../src/data/limity.js';
import { naprawLitery, wyciagZUchwaly } from '../src/data/uchwala.js';
import { katDachu } from '../src/data/zasady.js';
import type { Zabudowa } from '../src/engine/typy.js';
import { ustaleniaZLimitow } from '../src/licz.js';
import { zakresKatow } from '../src/parametry.js';

interface Teren {
  miasto: string;
  url: string;
  symbol: string;
  zabudowa: Zabudowa;
  limity?: Record<string, number>;
  /** „dach=stromy 30–45°”, „poddasze=w liczbie nr 2”: odczyt porównany z uchwałą zdanie po zdaniu. */
  zasady: string[];
  tekst: string;
}
const dane = (plik: string): Teren[] =>
  JSON.parse(readFileSync(new URL(`./dane/${plik}`, import.meta.url), 'utf8')) as Teren[];
const opis = (z: OdczytanaZasada): string =>
  `${z.pole}=${z.wartosc}${'kat' in z && z.kat ? ` ${z.kat.join('–')}°` : ''}${'razem' in z && z.razem ? ` nr ${z.razem}` : ''}`;
const czytaj = (tekst: string, symbol: string, z: Zabudowa) =>
  limityZTekstu(wyciagZUchwaly(naprawLitery(tekst), symbol), z, symbol);

describe('dachy, poddasza i podział działki z prawdziwych uchwał', () => {
  const tereny = [...dane('zasady.json'), ...dane('uchwaly.json')];
  it.each(tereny.map((t) => [`${t.miasto}, teren ${t.symbol}`, t] as const))('%s', (_, t) => {
    const o = czytaj(t.tekst, t.symbol, t.zabudowa);
    expect(o.zasady.map(opis), t.url).toEqual(t.zasady);
    if (t.limity)
      expect(Object.fromEntries(o.limity.map((l) => [l.pole, Math.round(l.wartosc * 1e4) / 1e4]))).toEqual(t.limity);
    for (const z of o.zasady) expect(z.cytat.length, `${z.pole} bez cytatu`).toBeGreaterThan(8);
  });
});

/** Uchwała z jednym terenem 1MN i podanymi zapisami. */
const teren = (zapisy: string, wspolne = '') =>
  czytaj(
    `§ 1. Uchwala się miejscowy plan zagospodarowania przestrzennego.
${wspolne}
§ 7. 1. Teren zabudowy mieszkaniowej jednorodzinnej, oznaczony symbolem 1MN.
2. Ustala się:
1) maksymalną wysokość budynków mieszkalnych: 9 m;
${zapisy}
§ 9. Uchwała wchodzi w życie po upływie 14 dni.`,
    '1MN',
    'jednorodzinna',
  );
const dach = (zapisy: string, wspolne?: string) =>
  teren(zapisy, wspolne)
    .zasady.filter((z) => z.pole === 'dach')
    .map(opis)
    .join();

describe('zapisy o dachu', () => {
  it.each([
    ['2) dachy dwuspadowe o nachyleniu od 30° do 45°, z dopuszczeniem dachu płaskiego;', 'dach=dowolny 30–45°'],
    [
      '2) dachy dwuspadowe o nachyleniu od 30° do 45°, z dopuszczeniem dachów płaskich nad tarasem;',
      'dach=stromy 30–45°',
    ],
    ['2) dachy strome;\n3) dla garaży i budynków gospodarczych dopuszcza się dachy płaskie;', 'dach=stromy'],
    ['2) dachy strome 35°–45°;\n3) dla parkingów wielopoziomowych dopuszcza się dachy płaskie;', 'dach=stromy 35–45°'],
    ['2) dachy dwuspadowe 15°-40°; dopuszcza się dachy jednospadowe o nachyleniu do 25°;', 'dach=stromy 15–40°'],
    ['2) dachy w kolorze ceglastym;', ''],
    ['2) dowolna geometria dachów;', 'dach=dowolny'],
    ['2) połacie dachu dla usług wolnostojących płaskie;\n3) dachy strome dla budynków mieszkalnych;', 'dach=stromy'],
  ])('%s', (zapis, wynik) => expect(dach(zapis)).toBe(wynik));

  it('sięga do paragrafu wspólnego, ale nie do słowniczka ani do strefy konserwatorskiej', () => {
    const wspolny = '§ 4. Zasady kształtowania zabudowy: dachy spadziste o nachyleniu połaci do 45°.';
    expect(dach('2) dachy zgodnie z § 4;', wspolny)).toBe('dach=stromy 0–45°');
    expect(dach('2) zieleń;', '§ 4. Ilekroć w uchwale jest mowa o:\n1) dach płaski – dach o nachyleniu do 10°;')).toBe(
      '',
    );
    expect(dach('2) zieleń;', '§ 4. W strefie ochrony konserwatorskiej dachy dwuspadowe o nachyleniu 45°.')).toBe('');
  });

  it('kąt w stopniach czyta też z plików, które zgubiły znak stopnia', () => {
    expect(katDachu('kąt nachylenia połaci od 300 do 450')).toEqual([30, 45]);
    expect(katDachu('dach o nachyleniu 20–45o')).toEqual([20, 45]);
    expect(katDachu('nachylenie nie większe niż 12°')).toEqual([0, 12]);
    expect(katDachu('spadek połaci do 20%')).toEqual([0, 11]);
    expect(katDachu('szerokość elewacji do 450 cm')).toBeUndefined();
  });
});

describe('poddasze w liczbie kondygnacji', () => {
  const uklad = (zapis: string) => {
    const u = ustaleniaZLimitow(teren(zapis), 'jednorodzinna', 1000);
    return [u.kondygnacje, u.pelneKondygnacje, u.dach];
  };
  it('„w tym poddasze”, „i poddasze” i „III kondygnacja w poddaszu” to trzy różne rzeczy', () => {
    expect(uklad('2) nie więcej niż 2 kondygnacje nadziemne, w tym poddasze użytkowe;')).toEqual([2, 1, 'stromy']);
    expect(uklad('2) 2 kondygnacje nadziemne+poddasze użytkowe;')).toEqual([3, 2, 'stromy']);
    expect(
      uklad(
        '2) nie więcej niż II kondygnacje nadziemne, przy dachu stromym (od 25° do 45°) dopuszcza się III kondygnację w formie poddasza;\n3) dachy strome lub płaskie;',
      ),
    ).toEqual([3, 2, 'dowolny']);
    expect(uklad('2) nie więcej niż 2 kondygnacje nadziemne;')).toEqual([2, undefined, undefined]);
  });
});

describe('co jeszcze czyta z planu', () => {
  const zasady = (zapisy: string) =>
    teren(zapisy)
      .zasady.filter((z) => z.pole !== 'dach')
      .map(opis);
  it('szerokość elewacji innego terenu nie obowiązuje tutaj', () => {
    expect(
      zasady(
        '2) szerokość elewacji frontowej do 16,0 m dla budynków na terenach oznaczonych symbolem 2MN, a na pozostałych nie określa się;',
      ),
    ).toEqual([]);
    expect(zasady('2) szerokość elewacji frontowej do 16,0 m;')).toEqual(['elewacja=16']);
  });
  it('jeden dom na działce, okap i front działki', () => {
    expect(
      zasady(
        '2) na jednej działce budowlanej dopuszcza się lokalizację jednego budynku mieszkalnego;\n3) wysokość do okapu nie większa niż 4,5 m;\n4) minimalna szerokość frontu działki: 18 m;',
      ),
    ).toEqual(['okap=4.5', 'front=18', 'jedenDom=true']);
  });
  it('cytat to słowa uchwały, także gdy liczba jest rzymska', () => {
    const o = teren('2) nie więcej niż II kondygnacje nadziemne;');
    const k = o.limity.find((l) => l.pole === 'kondygnacje');
    expect(k).toMatchObject({ wartosc: 2 });
    expect(k?.cytat).toContain('II kondygnacje');
  });
});

it('naprawia pliki, w których polskie litery zamieniły się w obce', () => {
  const zle = `maksymalna wysokoĞü zabudowy – 11m, poáacie dachu na kaĪdym obiekcie o pochyleniu od 20q do 40q, `;
  expect(naprawLitery(zle.repeat(12))).toContain(
    'maksymalna wysokość zabudowy – 11m, połacie dachu na każdym obiekcie o pochyleniu od 20° do 40°,',
  );
  // Pojedyncze obce nazwisko to jeszcze nie zepsuty plik.
  expect(naprawLitery('ulica Lüdersa i zespół Erdoğan')).toBe('ulica Lüdersa i zespół Erdoğan');
});

it('zakres kątów wpisany w rozmowie', () => {
  expect(zakresKatow('30-45')).toEqual([30, 45]);
  expect(zakresKatow('45–30°')).toEqual([30, 45]);
  expect(zakresKatow('do 35')).toEqual([0, 35]);
  expect(zakresKatow('40')).toEqual([40, 40]);
  expect(zakresKatow('dowolny')).toBeUndefined();
});
