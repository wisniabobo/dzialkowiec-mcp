import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { adresyDziennika, czyProjekt } from '../src/data/dzienniki.js';
import { BladZrodla } from '../src/data/http.js';
import { limityZTekstu, type OdczytanyLimit } from '../src/data/limity.js';
import { zaCzas } from '../src/data/pamiec.js';
import { odpowiedzGminy } from '../src/data/plany.js';
import { numeryStron } from '../src/data/skan.js';
import { type Uchwala, uszkodzonyTekst, wyciagZUchwaly, wZakresie, znajdzZapisy } from '../src/data/uchwala.js';
import type { Zabudowa } from '../src/engine/typy.js';

interface Przypadek {
  miasto: string;
  url: string;
  symbol: string;
  zabudowa: Zabudowa;
  oczekiwane: Record<string, number>;
  /** Uchwała zakazuje tu budynków i program musi to zauważyć. */
  zakaz?: boolean;
  /** Pola, których program nie może podać: ich wartości są w cudzym paragrafie albo w tabeli. */
  brak?: string[];
  tekst: string;
}
const dane = <T>(plik: string): T => JSON.parse(readFileSync(new URL(`./dane/${plik}`, import.meta.url), 'utf8'));
const wartosci = (l: OdczytanyLimit[]) => Object.fromEntries(l.map((x) => [x.pole, x.wartosc]));
const czytaj = (tekst: string, symbol: string, z: Zabudowa = 'wielorodzinna') =>
  limityZTekstu(wyciagZUchwaly(tekst, symbol), z, symbol);

describe('limity z prawdziwych uchwał', () => {
  const przypadki = dane<Przypadek[]>('uchwaly.json');
  it('zestaw obejmuje co najmniej 75 terenów z 35 miejscowości', () => {
    expect(przypadki.length).toBeGreaterThanOrEqual(75);
    expect(new Set(przypadki.map((p) => p.miasto)).size).toBeGreaterThanOrEqual(35);
  });
  it.each(przypadki.map((p) => [`${p.miasto}, teren ${p.symbol}`, p] as const))('%s', (_, p) => {
    const { limity, zakaz } = czytaj(p.tekst, p.symbol, p.zabudowa);
    const v = wartosci(limity);
    expect(!!zakaz, `zakaz: ${zakaz}`).toBe(!!p.zakaz);
    for (const k of p.brak ?? []) expect(v[k], `${k} nie jest z tego terenu`).toBeUndefined();
    for (const [k, ile] of Object.entries(p.oczekiwane)) expect(v[k], `${k} w ${p.url}`).toBeCloseTo(ile, 2);
    for (const l of limity) expect(l.cytat.length, `${l.pole} bez cytatu`).toBeGreaterThan(10);
  });
});

describe('czego odczyt nie może zrobić', () => {
  const par = (tresc: string) =>
    `§ 1. Uchwala się miejscowy plan zagospodarowania przestrzennego.\n${tresc}\n§ 9. Uchwała wchodzi w życie po upływie 14 dni.`;

  it('nie bierze zapisów sąsiedniego terenu, także gdy symbol kończy się dwukropkiem', () => {
    const t = par(`§ 2. 1. Wyznacza się tereny zabudowy mieszkaniowej wielorodzinnej od 1MW do 3MW.
2. Ustala się:
1) dla terenu 1MW:
a) maksymalną wysokość zabudowy: 14 m,
b) maksymalny udział powierzchni zabudowy: 15%;
2) dla terenu 2MW:
a) maksymalną wysokość zabudowy: 30 m,
b) maksymalny udział powierzchni zabudowy: 45%.`);
    expect(wartosci(czytaj(t, '2MW').limity)).toMatchObject({ wysokosc: 30, zabudowa: 0.45 });
    expect(wartosci(czytaj(t, '1MW').limity)).toMatchObject({ wysokosc: 14, zabudowa: 0.15 });
    expect(czytaj(t, '3MW').limity).toEqual([]);
  });

  it('w tabeli „symbol | ustalenia” bierze tylko swój wiersz', () => {
    const t = par(`§ 2. Parametry zabudowy:
1MW 1. Zabudowę należy kształtować o wysokości do 3 kondygnacji nadziemnych.
2. Ustala się wskaźnik intensywności zabudowy od 0,5 do 1,0.
2MW, 1. Zabudowę należy kształtować o wysokości do 6 kondygnacji nadziemnych.
3MW
2. Ustala się wskaźnik intensywności zabudowy od 0,5 do 2,0.`);
    expect(wartosci(czytaj(t, '1MW').limity)).toMatchObject({ kondygnacje: 3, intensywnosc: 1 });
    expect(wartosci(czytaj(t, '3MW').limity)).toMatchObject({ kondygnacje: 6, intensywnosc: 2 });
  });

  it('w jednym zdaniu o dwóch grupach terenów wybiera swoją', () => {
    const t = par(`§ 2. 1. Wyznacza się tereny usług, oznaczone symbolami od 1U do 5U.
2. Ustala się:
1) maksymalna wysokość zabudowy: dla terenów 1U, 2U, 3U
– 12,0 m tj. maksymalnie 3 kondygnacje nadziemne; dla terenów 4U, 5U - 15,0 m tj. maksymalnie 4 kondygnacje nadziemne;`);
    expect(wartosci(czytaj(t, '2U', 'biurowa').limity)).toMatchObject({ wysokosc: 12, kondygnacje: 3 });
    expect(wartosci(czytaj(t, '5U', 'biurowa').limity)).toMatchObject({ wysokosc: 15, kondygnacje: 4 });
  });

  it('słowa przy liczbie są ważniejsze niż nagłówek całego terenu', () => {
    const t = par(`§ 2. 1. Dla terenów zabudowy usługowo-mieszkaniowej, oznaczonych symbolem 1UM, ustala się:
1) wskaźnik powierzchni zabudowy – maksymalnie:
a) dla zabudowy mieszkaniowej:
- wielorodzinnej 25%,
- jednorodzinnej 35%,
b) zabudowy usługowej 40%;
2) maksymalna wysokość zabudowy:
a) budynki mieszkalne – 12,0 m,
b) inne obiekty – 5,0 m;`);
    expect(wartosci(czytaj(t, '1UM', 'biurowa').limity)).toMatchObject({ zabudowa: 0.4 });
    expect(wartosci(czytaj(t, '1UM').limity)).toMatchObject({ zabudowa: 0.25, wysokosc: 12 });
  });

  it('limit ze strefy z rysunku podaje osobno', () => {
    const t = par(`§ 2. 1. Wyznacza się Teren zabudowy mieszkaniowej wielorodzinnej, oznaczony symbolem MW.1.
2. Ustala się:
1) maksymalną wysokość zabudowy: 25 m, a w strefie obniżonej wysokości zabudowy 16 m;
2) wskaźnik intensywności zabudowy: 0,1 – 2,5.`);
    const o = czytaj(t, 'MW.1');
    expect(wartosci(o.limity)).toMatchObject({ wysokosc: 25, intensywnosc: 2.5 });
    expect(wartosci(o.wStrefie)).toEqual({ wysokosc: 16 });
  });

  it('nie myli limitu altany, odległości ani warunku z limitem budynku', () => {
    const t = par(`§ 2. 1. Teren zabudowy mieszkaniowej jednorodzinnej oznaczony symbolem 4MN.
2. Ustala się:
1) wysokość zabudowy do 9 m, w odległości co najmniej 4 m od granicy, wysokość wiat i altan do 3,5 m;
2) dla budynków o powierzchni zabudowy nieprzekraczającej 500 m2 miejsca postojowe wyłącznie na terenie;
3) maksymalną wysokość obiektów budowlanych niebędących budynkami: 20 m.`);
    expect(wartosci(czytaj(t, '4MN', 'jednorodzinna').limity)).toEqual({ wysokosc: 9 });
  });

  it('tabeli wyjętej z PDF-a nie zgaduje', () => {
    const wiersze = Array.from({ length: 40 }, (_, i) => `C4.4 ${i + 1}MN2 UU1 30% 50% 0,001 1,0\n12 m,\n6 m`).join(
      '\n',
    );
    const t = par(
      `§ 2. Dla terenów oznaczonych symbolami jak niżej ustala się wysokość zabudowy i wskaźniki:\n${wiersze}`,
    );
    expect(czytaj(t, '5MN2', 'jednorodzinna').limity).toEqual([]);
  });

  it('bez paragrafu o terenie nie podaje żadnej liczby', () => {
    const t = par(`§ 2. 1. Teren zabudowy usługowej oznaczony symbolem 1U.
2. Ustala się maksymalną wysokość zabudowy: 12 m.
§ 3. Ustala się wskaźniki: 1,5 miejsca postojowego na 1 mieszkanie w zabudowie wielorodzinnej.`);
    expect(czytaj(t, '7MW').limity).toEqual([]);
  });

  it('nie oddaje uwag mieszkańców do projektu planu', () => {
    const t = `${par(`§ 2. 1. Teren zabudowy mieszkaniowej oznaczony symbolem 5MW.\n2. Ustala się maksymalną wysokość zabudowy: 12 m.`)}
Załącznik nr 2. Rozstrzygnięcie o sposobie rozpatrzenia uwag do projektu planu.
§ 1. Uwaga nr 1 dotyczy terenu 5MW. Zgłaszający: Jan Kowalski. Wnosi o wysokość zabudowy: 30 m.`;
    const w = wyciagZUchwaly(t, '5MW');
    expect(w.tresc).not.toContain('Kowalski');
    expect(wartosci(limityZTekstu(w, 'wielorodzinna', '5MW').limity)).toEqual({ wysokosc: 12 });
  });
});

describe('dziwne pliki', () => {
  it.each([
    '1 maksymalna wysokość 1\n',
    '1 ',
    '\n',
    'a ',
    'zakaz lokalizacji nowych ',
    'terenów 1MN, 2MN, ',
    'z wyjątkiem terenu 1MN ',
    '- a\n',
  ])('tekst z samych powtórzeń „%s” nie zawiesza odczytu', (z) => {
    const srodek = z.repeat(Math.ceil(60_000 / z.length));
    const t = `§ 1. Plan.\n§ 2. Dla terenu 1MN ustala się:\n1) wysokość zabudowy: ${srodek} 9 m;\n2) zieleń.`;
    const start = Date.now();
    czytaj(t, '1MN', 'jednorodzinna');
    expect(Date.now() - start).toBeLessThan(3000);
  });

  it('tekst źle rozpoznany ze skanu albo bez polskich liter jest oznaczony', () => {
    const dobry = 'Dla terenu oznaczonego symbolem ustala się wysokość zabudowy do 9 m oraz zieleń na działce. '.repeat(
      60,
    );
    expect(uszkodzonyTekst(dobry)).toBe(false);
    expect(uszkodzonyTekst(dobry.replaceAll('zabudowy', 'zabu7dowy'))).toBe(true);
    expect(uszkodzonyTekst(dobry.replace(/[ąćęłńóśźż]/g, ' '))).toBe(true);
  });
});

describe('zakresy symboli', () => {
  it.each([
    ['od 105.03-MW1 do 105.03-MW10', '105.03-MW7', true],
    ['od 105.03-MW11 do 105.03-MW17', '105.03-MW7', false],
    ['od 82.05-MW2 do 82.05- MW4 - 30%', '82.05-MW3', true],
    ['dla terenu 82.05-MW1 – 4 kondygnacje', '82.05-MW2', false],
    ['1MN-10MN', '3MN', true],
    ['MW.1–MW.21', 'MW.5', true],
    ['od 1U1 do 8U1', '5U1', true],
  ])('„%s” a %s', (tekst, symbol, jest) => expect(wZakresie(tekst, symbol)).toBe(jest));
});

describe('odpowiedzi serwisów gmin', () => {
  const g = dane<Record<string, string>>('gminy.json');
  it('Konstancin: tabela z tytułem nad dwiema kolumnami i link do uchwały', () => {
    const o = odpowiedzGminy(g.konstancin as string);
    expect(o.stan).toBe('plan');
    expect(o.akt).toMatchObject({ tytul: '028 MPZP sołectwa Kierszek', uchwala: '287/V/22/2008', od: '2009-07-08' });
    expect(o.linki[0]).toMatch(/287-V-22-2008\.pdf$/);
  });
  it('Bydgoszcz: plan bez symbolu to nadal plan, a rysunek nie jest linkiem do uchwały', () => {
    const o = odpowiedzGminy(g.bydgoszcz as string);
    expect(o.stan).toBe('plan');
    expect(o.akt?.uchwala).toMatch(/XVII\/327\/11/);
    expect(o.linki).toEqual([]);
  });
  it('Katowice i Nowy Targ: symbol pod różnymi nazwami pól', () => {
    expect(odpowiedzGminy(g.katowice as string).symbol).toBe('7MW');
    expect(odpowiedzGminy(g.nowytarg as string).symbol).toBe('WS.1');
    expect(odpowiedzGminy(g.legnica as string).symbol).toBe('2MN/U');
  });
  it.each([
    'msWMSFeatureInfo(): WMS server error. Layer(s) specified in QUERY_LAYERS parameter is not offered.',
    "Parameter 'layers' can not be empty.",
    'Could not find layer mpzpbielskobiala:obowiazujacejednostkiaktualne',
    'm. Przykład: brak serwisu WMS',
  ])('błąd serwisu nie znaczy „nie ma planu”: %s', (t) => expect(odpowiedzGminy(t).stan).toBe('blad'));
  it('pusta odpowiedź działającego serwisu', () => {
    expect(odpowiedzGminy('m. Kielce: brak wyniku dla wskazanego obszaru').stan).toBe('pusto');
    expect(odpowiedzGminy(g.rzeszow as string).stan).toBe('pusto');
  });
  it('plan dopiero w opracowaniu nie jest planem obowiązującym', () => {
    const t =
      '<table><tr><td>tytul</td><td>MPZP Centrum</td></tr><tr><td>status</td><td>w opracowaniu</td></tr></table>';
    expect(odpowiedzGminy(t).stan).toBe('pusto');
  });
});

describe('dziennik urzędowy i projekty uchwał', () => {
  it.each([
    [
      'uchwała ogłoszona w Dzienniku Urzędowym Województwa Małopolskiego z dnia 3 czerwca 2019 r., poz. 4269 (odnośnik)',
      'https://edziennik.malopolska.uw.gov.pl/WDU_K/2019/4269/akt.pdf',
    ],
    ['Dz. Urz. Woj. Śl. z 2025 r. poz. 7564', 'https://dzienniki.slask.eu/WDU_S/2025/7564/akt.pdf'],
    [
      'Dz.Urz. Woj. Wielkopolskiego poz. 5496 z dnia 1 czerwca 2023 r.',
      'https://edziennik.poznan.uw.gov.pl/WDU_P/2023/5496/akt.pdf',
    ],
  ])('%s', (tekst, url) => expect(adresyDziennika(tekst)).toEqual([url]));
  it('Dziennik Ustaw ani numery sprzed e-dzienników nie dają adresu', () => {
    expect(adresyDziennika('(t. j. Dz. U. z 2018 r., poz. 1945)')).toEqual([]);
    expect(adresyDziennika('Dz. Urz. Woj. Maz. Nr 97 poz. 2710 z dnia 23 czerwca 2009 r.')).toEqual([]);
  });
  it('odróżnia projekt od uchwały', () => {
    expect(
      czyProjekt('UCHWAŁA NR XVI/312/19 RADY MIASTA KRAKOWA z dnia 22 maja 2019 r. … uwag do projektu planu'),
    ).toBe(false);
    expect(
      czyProjekt(
        'ZARZĄDZENIE Nr 1040/2019 PREZYDENTA MIASTA w sprawie przyjęcia i przekazania pod obrady projektu uchwały. UCHWAŁA NR XVI/312/19',
      ),
    ).toBe(true);
    expect(
      czyProjekt(
        'Projekt miejscowego planu zagospodarowania przestrzennego. Edycja do wyłożenia do publicznego wglądu',
      ),
    ).toBe(true);
    expect(czyProjekt('UCHWAŁA NR …./…./19 projekt uchwały Rady Gminy')).toBe(true);
  });
  it('projekt ustępuje uchwale, nawet gdy leży wyżej na stronie, a sam nigdy nie udaje obowiązującego', async () => {
    const plan = (h: number) =>
      `§ 1. Uchwala się plan.\n§ 2. 1. Wyznacza się Teren zabudowy mieszkaniowej wielorodzinnej, oznaczony symbolem MW.1.\n2. Ustala się maksymalną wysokość zabudowy: ${h} m;\n3. wskaźnik intensywności zabudowy: 0,1 – 1,2.`;
    const strony: Record<string, Uchwala> = {
      'https://bip.test/plan': {
        url: 'https://bip.test/plan',
        tekst: 'Plan miejscowy',
        pliki: [
          { opis: 'Tekst projektu uchwały', url: 'https://bip.test/a.pdf' },
          { opis: 'Treść uchwały', url: 'https://bip.test/b.pdf' },
        ],
      },
      'https://bip.test/a.pdf': { url: 'https://bip.test/a.pdf', tekst: plan(11), pliki: [], projekt: true },
      'https://bip.test/b.pdf': { url: 'https://bip.test/b.pdf', tekst: plan(16), pliki: [] },
    };
    const zDysku = (bez?: string) => async (u: string) => {
      const s = strony[u];
      if (!s || u === bez) throw new BladZrodla('Uchwała', 'plik ma ponad 60 MB', 413);
      return s;
    };
    const dobre = await znajdzZapisy('https://bip.test/plan', 'MW.1', zDysku());
    expect(dobre.u.projekt).toBeFalsy();
    expect(wartosci(limityZTekstu(dobre.w, 'wielorodzinna', 'MW.1').limity).wysokosc).toBe(16);
    const tylkoProjekt = await znajdzZapisy('https://bip.test/plan', 'MW.1', zDysku('https://bip.test/b.pdf'));
    expect(tylkoProjekt.u.projekt).toBe(true);
    expect(tylkoProjekt.pominiete).toEqual([
      { url: 'https://bip.test/b.pdf', powod: expect.stringContaining('60 MB') },
    ]);
  });
});

describe('skany i pamięć', () => {
  it('numery stron', () => {
    expect(numeryStron('6-8')).toEqual([6, 7, 8]);
    expect(numeryStron('3, 5')).toEqual([3, 5]);
    expect(numeryStron('1-50')).toHaveLength(3);
    expect(numeryStron(undefined)).toEqual([1, 2]);
  });
  it('długa praca trwa dalej w tle, a drugie wywołanie się do niej podłącza', async () => {
    let ile = 0;
    const praca = () => new Promise<number>((ok) => setTimeout(() => ok(++ile), 60));
    expect(await zaCzas('k', praca, 5)).toBeNull();
    expect(await zaCzas('k', praca, 500)).toEqual({ dane: 1 });
    expect(ile).toBe(1);
  });
});
