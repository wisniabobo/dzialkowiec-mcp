import { describe, expect, it } from 'vitest';
import { adresPrywatny, sprawdzAdres } from '../src/data/publiczny.js';
import {
  naprawLitery,
  ocenaOdnosnika,
  type Uchwala,
  wyciagZUchwaly,
  wZakresie,
  wzorSymbolu,
  znajdzZapisy,
} from '../src/data/uchwala.js';

describe('symbol terenu', () => {
  it('różne zapisy tego samego symbolu', () => {
    const w = wzorSymbolu('1MW');
    for (const t of ['terenu 1MW ustala', 'symbolem 1 MW,', 'oznaczonego 1.MW.']) expect(t).toMatch(w);
  });
  it('nie myli z innym terenem', () => {
    const w = wzorSymbolu('1MW');
    for (const t of ['terenu 11MW', 'terenu 1MWU', 'terenu 1MN', '21.1MWx']) expect(t).not.toMatch(w);
    expect('teren MW.12').not.toMatch(wzorSymbolu('MW.1'));
    expect('teren MW/U').toMatch(wzorSymbolu('MW/U'));
  });
  it('rozpoznaje, że zakres obejmuje teren', () => {
    expect(wZakresie('oznaczone symbolami MW.1-MW.21, o podstawowym', 'MW.5')).toBe(true);
    expect(wZakresie('symbolami od MN/MW.1 do MN/MW.3', 'MN/MW.2')).toBe(true);
    expect(wZakresie('symbolami MW/U.1 - MW/U. 7 o', 'MW/U.3')).toBe(true);
    expect(wZakresie('tereny 1MN–6MN', '4MN')).toBe(true);
    expect(wZakresie('tereny od 1MN do 6MN', '7MN')).toBe(false);
    expect(wZakresie('Terenach MW.2 – MW.5, MW.7 – MW.12', 'MW.6')).toBe(false);
    expect(wZakresie('MN/MW.1 – MN/MW.3', 'MW.2')).toBe(false);
  });
});

const UCHWALA = `§ 1. 1. Uchwala się miejscowy plan zagospodarowania przestrzennego.
§ 5. Zasady parkowania: ustala się minimalną liczbę miejsc postojowych: 1,2 miejsca na każde mieszkanie.
§ 12. 1. Dla terenu oznaczonego symbolem 1MW ustala się:
1) przeznaczenie: zabudowa mieszkaniowa wielorodzinna;
2) maksymalna intensywność zabudowy: 1,4;
3) maksymalna wysokość zabudowy: 16 m;
4) minimalny udział powierzchni biologicznie czynnej: 30%.
§ 13. 1. Dla terenu oznaczonego symbolem 11MW ustala się: maksymalna wysokość zabudowy: 25 m.
§ 20. Uchwała wchodzi w życie po upływie 14 dni.`;

describe('wyciąg z uchwały', () => {
  it('zwraca właściwy teren i zasady parkowania, bez sąsiedniego terenu', () => {
    const w = wyciagZUchwaly(UCHWALA, '1MW');
    expect(w.znaleziono).toBe(true);
    expect(w.tresc).toContain('intensywność zabudowy: 1,4');
    expect(w.tresc).toContain('1,2 miejsca na każde mieszkanie');
    expect(w.tresc).not.toContain('25 m');
    expect(w.symbole).toContain('11MW');
  });
  it('gdy symbolu nie ma w tekście, mówi o tym', () => {
    expect(wyciagZUchwaly(UCHWALA, '7U').znaleziono).toBe(false);
  });
  it('mieści się w limicie', () => {
    expect(wyciagZUchwaly(UCHWALA.repeat(60), '1MW', 900).tresc.length).toBeLessThanOrEqual(1000);
  });
  it('strona urzędu bez paragrafów to nie uchwała', () => {
    expect(wyciagZUchwaly('Używamy plików cookie. Przeznaczenie terenów. Pliki do pobrania', 'MW.1').tresc).toBe('');
  });
});

/** Układ zapisów jak w krakowskich planach: jeden paragraf dla wielu terenów, wartości w wyliczeniach. */
const WIELE_TERENOW = `§ 14. 1. Ustala się zasady obsługi parkingowej:
1) określa się minimalną liczbę miejsc postojowych, według poniższych wskaźników:
a) budynki w zabudowie jednorodzinnej - 2 miejsca na 1 dom,
b) budynki w zabudowie wielorodzinnej - 1,2 miejsca
na 1 mieszkanie,
c) cmentarze - 10 miejsc na 1000 m²;
2) określa się minimalną liczbę stanowisk dla rowerów:
a) budynki mieszkalne w zabudowie wielorodzinnej - 0,5 miejsca na 1 mieszkanie.
§ 18. 1. Wyznacza się Tereny zabudowy mieszkaniowej wielorodzinnej niskiej intensywności, oznaczone
symbolami MW.1-MW.4.
2. W zakresie kształtowania zabudowy ustala się:
1) dla terenu MW.1:
a) minimalny wskaźnik terenu biologicznie czynnego: 14 %,
b) wskaźnik intensywności zabudowy: 1,5 – 1,7;
2) dla terenów MW.2,
MW.3:
a) minimalny wskaźnik terenu biologicznie czynnego: 50 %,
b) wskaźnik intensywności zabudowy: 1,0 – 1,6;
3) maksymalną wysokość zabudowy:
a) w Terenach MW.1, MW.4: 25 m,
b) w Terenach MW.2 – MW.3: 16 m,
c) dla altan, z wyjątkiem terenu MW.1: 4 m.
3. W granicach terenu MW.4 dopuszcza się garaż o wysokości 12 m.`;

describe('jeden paragraf dla wielu terenów', () => {
  const { znaleziono, tresc } = wyciagZUchwaly(WIELE_TERENOW, 'MW.3');
  it('zostawia wartości wskazanego terenu', () => {
    expect(znaleziono).toBe(true);
    for (const t of ['50 %', '1,0 – 1,6', 'MW.2 – MW.3: 16 m']) expect(tresc).toContain(t);
  });
  it('usuwa wartości innych terenów, ale nie wyjątki, które mówią o pozostałych', () => {
    for (const t of ['14 %', '1,5 – 1,7', '25 m', 'garaż o wysokości']) expect(tresc).not.toContain(t);
    expect(tresc).toContain('dla altan, z wyjątkiem terenu MW.1: 4 m');
  });
  it('podaje miejsca dla samochodów, bez rowerów i cmentarzy', () => {
    expect(tresc).toMatch(/wielorodzinnej - 1,2 miejsca na 1 mieszkanie/);
    expect(tresc).not.toContain('0,5 miejsca');
    expect(tresc).not.toContain('cmentarze');
  });
});

describe('dojście do tekstu uchwały', () => {
  const strona = (url: string, pliki: Uchwala['pliki'], tekst = ''): Uchwala => ({ url, tekst, pliki });
  const siec: Record<string, Uchwala> = {
    'https://bip/plan': strona('https://bip/plan', [
      { opis: 'Rysunek planu – załącznik nr 1', url: 'https://bip/rysunek' },
      { opis: 'Rozstrzygnięcie uwag – załącznik nr 2 do uchwały', url: 'https://bip/uwagi' },
      { opis: 'Tekst planu (uchwała nr XII/3)', url: 'https://bip/karta' },
    ]),
    'https://bip/karta': strona('https://bip/karta', [{ opis: 'zobacz załącznik', url: 'https://bip/plik.php?id=1' }]),
    'https://bip/plik.php?id=1': strona('https://bip/plik.php?id=1', [], UCHWALA),
  };
  it('idzie za właściwym odnośnikiem przez dwie podstrony i nie otwiera zbędnych', async () => {
    const otwarte: string[] = [];
    const { u, w } = await znajdzZapisy('https://bip/plan', '1MW', async (url) => {
      otwarte.push(url);
      return siec[url] ?? Promise.reject(new Error('404'));
    });
    expect(w.znaleziono).toBe(true);
    expect(u.url).toBe('https://bip/plik.php?id=1');
    expect(otwarte).toHaveLength(3);
  });
  it('odróżnia treść uchwały od rysunków i załączników', () => {
    const o = (opis: string, url = 'https://bip/x') => ocenaOdnosnika({ opis, url });
    expect(o('Tekst planu (uchwała nr XII/3)')).toBeGreaterThan(o('Uchwała w sprawie opłat'));
    for (const z of ['Rysunek planu', 'Prognoza oddziaływania', 'Uchwała krajobrazowa', 'Polityka prywatności'])
      expect(o(z), z).toBe(0);
  });
});

it('naprawia polskie litery ze starych plików PDF', () => {
  const zly = 'wskaŸnik powierzchni biologicznie czynnej, u¿ytkowanie, ¿e, siê, s¹, w³aœciwy, mieszkañców, byæ '.repeat(
    3,
  );
  expect(naprawLitery(zly)).toContain('wskaźnik powierzchni biologicznie czynnej, użytkowanie, że, się, są, właściwy');
  const dobry = 'Powierzchnia 100 m³, tolerancja ±5%, łąka, żółty';
  expect(naprawLitery(dobry)).toBe(dobry);
});

describe('ochrona przed adresami wewnętrznymi', () => {
  it('rozpoznaje adresy prywatne', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
      '0.0.0.0',
    ])
      expect(adresPrywatny(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '193.17.41.99', '2606:4700::1111'])
      expect(adresPrywatny(ip), ip).toBe(false);
  });
  it('odrzuca złe adresy', async () => {
    for (const u of [
      'file:///etc/passwd',
      'http://127.0.0.1/x',
      'http://localhost/x',
      'https://a:b@example.com/',
      'http://[::1]/',
      'http://169.254.169.254/latest',
      'https://example.com:22/',
      'nie-adres',
    ])
      await expect(sprawdzAdres(u), u).rejects.toThrow();
  });
});
