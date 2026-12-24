import { afterEach, describe, expect, it } from 'vitest';
import { type BudynekEwid, polaczBudynki } from '../src/data/budynki.js';
import { niebudowlany, tenSamSymbol } from '../src/data/symbole.js';
import { rysunekWektorowy } from '../src/data/tereny.js';
import { plikiPortalu } from '../src/data/uchwala.js';
import { policzChlonnosc, type ZapytanieChlonnosci } from '../src/engine/chlonnosc.js';
import { ocenIstniejace, ocenNadbudowe } from '../src/engine/istniejace.js';
import { przylega, scianyWGranicy } from '../src/engine/plomba.js';
import { czescWTerenie, przedLinia, type StrefaPlanu } from '../src/engine/strefa.js';
import type { BudynekIstniejacy, Ustalenia } from '../src/engine/typy.js';
import { type Dzialka, dzialkaZObrysow } from '../src/geo/dzialka.js';
import { odlegloscObszarow, type Pierscien, pole, prostokat, przeciecie } from '../src/geo/geometria.js';
import { strefaPlanu } from '../src/licz.js';
import { svgNaPng } from '../src/render/png.js';
import { rysujRzut } from '../src/render/rzut.js';
import { rozbieznosci } from '../src/server.js';
import { opisZastanych } from '../src/tools/zastane.js';

/** Działka z ulicą od południa. Początek układu wypada w jej środku, więc do obrysów dodajemy to samo przesunięcie. */
const dzialka = (r: Pierscien): Dzialka => {
  const d = dzialkaZObrysow([r]);
  for (const b of d.boki) b.sasiedztwo = b.strona === 'południe' ? 'droga' : 'niezabudowana';
  return d;
};
const lokalnie = (d: Dzialka, r: Pierscien): Pierscien =>
  r.map((p) => ({ x: p.x - d.poczatek.x, y: p.y - d.poczatek.y }));
const stoi = (d: Dzialka, r: Pierscien, o: Partial<BudynekIstniejacy> = {}): BudynekIstniejacy => {
  const rzut = [lokalnie(d, r)];
  return {
    rzut,
    wysokosc: 1 + 3 * (o.kondygnacje ?? 1),
    wysokoscZ: 'dane',
    mieszkalny: true,
    rodzaj: 'mieszkalny',
    opis: 'budynek',
    powierzchnia: pole(rzut),
    naTerenie: pole(przeciecie(rzut, d.obrys)),
    ...o,
  };
};
const licz = (d: Dzialka, ustalenia: Ustalenia, reszta: Partial<ZapytanieChlonnosci> = {}) =>
  policzChlonnosc({
    dzialka: d,
    zabudowa: 'wielorodzinna',
    ustalenia,
    otoczenie: { budynki: [], drogi: [] },
    szerokosc: 52,
    dlugosc: 19,
    ...reszta,
  });

describe('budynki, które już stoją', () => {
  const d = dzialka(prostokat(0, 0, 70, 60));
  const ewid = (r: Pierscien, o: Partial<BudynekEwid> = {}): BudynekEwid => ({
    id: 'X.1_BUD',
    rodzaj: 'mieszkalny',
    rzut: [lokalnie(d, r)],
    ...o,
  });

  it('ewidencja: budynek na działce, częściowo na działce, sąsiad i skrawek przy granicy', () => {
    const o = polaczBudynki(
      d,
      [
        ewid(prostokat(10, 10, 30, 22), { nad: 4, pod: 1, id: 'cały' }),
        ewid(prostokat(60, 30, 85, 42), { id: 'częściowo' }),
        ewid(prostokat(80, 0, 95, 12), { id: 'sąsiad', nad: 2 }),
        ewid(prostokat(69.8, 45, 82, 57), { id: 'przy granicy' }),
      ],
      null,
    );
    expect(o.naDzialce.map((b) => b.id)).toEqual(['cały', 'częściowo']);
    expect(o.naDzialce[0]).toMatchObject({ kondygnacje: 4, podziemne: 1, wielorodzinny: true, naTerenie: 240 });
    expect(o.naDzialce[1]?.naTerenie).toBeCloseTo(120, 0);
    // Ten, który stoi głównie u sąsiada, jest też sąsiadem: trzeba zachować od niego odległość.
    expect(o.budynki).toHaveLength(3);
  });

  it('OpenStreetMap dokłada wysokość i nowe budynki, ale nie powtarza znanych', () => {
    const osm = {
      budynki: [
        {
          rzut: [lokalnie(d, prostokat(80.5, 0.3, 95.5, 12.3))],
          wysokosc: 22,
          wysokoscZ: 'dane' as const,
          mieszkalny: true,
        },
        {
          rzut: [lokalnie(d, prostokat(0, 70, 12, 80))],
          wysokosc: 8,
          wysokoscZ: 'szacunek' as const,
          mieszkalny: true,
        },
      ],
      naDzialce: [],
      drogi: [],
      linie: [],
      obszary: [],
      uslugi: [],
      terenZabudowy: false,
      blisko: true,
      daleko: true,
    };
    const o = polaczBudynki(d, [ewid(prostokat(80, 0, 95, 12))], osm);
    expect(o.budynki).toHaveLength(2);
    expect(o.budynki[0]).toMatchObject({ wysokosc: 22, wysokoscZ: 'dane' });
  });

  it('blok, szkoła i zabytek zostają, stary dom idzie do rozbiórki, a decyzja użytkownika jest ważniejsza', () => {
    const b = [
      stoi(d, prostokat(5, 5, 25, 17), { wielorodzinny: true, kondygnacje: 4 }),
      stoi(d, prostokat(40, 5, 50, 15), { kondygnacje: 2 }),
      stoi(d, prostokat(40, 40, 50, 50), { rodzaj: 'inny', zabytek: true }),
    ];
    expect(ocenIstniejace(b, d)?.budynki.map((x) => x.zostaje)).toEqual([true, false, true]);
    expect(ocenIstniejace(b, d, 'rozbiorka')?.zostaje.zabudowa).toBe(0);
    const s = ocenIstniejace(b, d, 'zostaja');
    expect(s?.calkowita).toBeCloseTo(240 * 4 + 200, 6);
    expect(s?.niepelne).toBe(true);
    expect(ocenIstniejace([], d)).toBeNull();
  });

  it('to, co zostaje, zabiera limity, a nowy budynek trzyma od niego 8 m', () => {
    const u = { intensywnosc: 1, zabudowa: 0.4, kondygnacje: 4, zielen: 0.25, miejscNaMieszkanie: 0.5 };
    const blok = stoi(d, prostokat(6, 6, 26, 18), { wielorodzinny: true, kondygnacje: 4 });
    const pusta = licz(d, u);
    const obok = licz(d, u, { istniejace: [blok] });
    const w = obok.warianty[0];
    expect(w).toBeDefined();
    expect(w?.intensywnosc).toBeLessThanOrEqual(1.0001);
    expect((w?.powierzchnie.calkowita ?? 0) + 960).toBeLessThanOrEqual(d.powierzchnia * 1.0001);
    expect(w?.powierzchnie.calkowita).toBeLessThan((pusta.warianty[0]?.powierzchnie.calkowita ?? 0) - 900);
    for (const b of w?.bryly ?? []) expect(odlegloscObszarow([b.rzut], blok.rzut)).toBeGreaterThan(7.98);
    expect(w?.kontrole.find((k) => k.nazwa === 'Intensywność')?.opis).toContain('to, co już stoi');
    expect(obok.istniejace?.drugi).toMatchObject({ los: 'rozbiorka' });
    expect(obok.istniejace?.drugi?.uzytkowa).toBeGreaterThan(w?.powierzchnie.pum ?? 0);
  });

  it('nadbudowa: ile pięter mieści jeszcze plan i co ją zatrzymuje', () => {
    const blok = stoi(d, prostokat(6, 6, 26, 18), { wielorodzinny: true, kondygnacje: 4, wysokosc: 13 });
    const s = ocenIstniejace([blok], d);
    if (!s) throw new Error('brak stanu');
    const A = d.powierzchnia;
    expect(ocenNadbudowe(s, { kondygnacje: 4, wysokosc: 15 }, A)).toMatchObject({ dodatkowe: 0, ogranicza: '4 kond.' });
    expect(ocenNadbudowe(s, { kondygnacje: 8, wysokosc: 20 }, A)).toMatchObject({
      dodatkowe: 2,
      calkowita: 480,
      ogranicza: 'wysokość 20 m',
    });
    expect(ocenNadbudowe(s, { kondygnacje: 8, intensywnosc: 1300 / A }, A)).toMatchObject({ dodatkowe: 1 });
    // Bez limitu wysokości nie ma o czym mówić, a cudzego budynku nikt tu nie nadbuduje.
    expect(ocenNadbudowe(s, { intensywnosc: 2 }, A)).toBeUndefined();
    const wynik = licz(d, { kondygnacje: 4, zabudowa: 0.4 }, { istniejace: [blok] });
    expect(opisZastanych(wynik).join(' ')).toContain('Nadbudowa: nie, budynek ma już 4 kond.');
  });

  it('gdy budynek zużył cały limit, wynik mówi to wprost', () => {
    const blok = stoi(d, prostokat(5, 5, 45, 20), { wielorodzinny: true, kondygnacje: 5 });
    const c = licz(d, { intensywnosc: 0.7, kondygnacje: 4 }, { istniejace: [blok] });
    expect(c.warianty).toHaveLength(0);
    expect(c.uwagi[0]).toMatch(/Nic nie dobudujesz: to, co stoi, ma intensywność ok\. 0,71, a plan pozwala na 0,7/);
  });

  it('dach nad jedną kondygnacją: bez danych o piętrach przyjmujemy najmniej, a nie zero', () => {
    const c = licz(
      d,
      { intensywnosc: 1, kondygnacje: 4 },
      {
        istniejace: [stoi(d, prostokat(5, 5, 45, 20), { wielorodzinny: true })],
      },
    );
    expect(c.istniejace?.niepelne).toBe(true);
    expect(c.istniejace?.zostaje.calkowita).toBeCloseTo(600, 6);
  });
});

describe('rysunek planu w wektorach', () => {
  const d = dzialka(prostokat(0, 0, 40, 50));
  const strefa = (o: Partial<StrefaPlanu> = {}): StrefaPlanu => ({
    symbol: '1MN',
    obrys: [lokalnie(d, prostokat(-100, 10, 140, 200))],
    udzial: 0.8,
    reszta: [{ symbol: '3KDL', udzial: 0.2 }],
    drogi: [{ symbol: '3KDL', obrys: [lokalnie(d, prostokat(-100, -20, 140, 10))] }],
    linie: [],
    ...o,
  });

  it('działkę zawężamy do terenu, a nowy bok biegnie po linii rozgraniczającej ulicę', () => {
    const c = czescWTerenie(d, strefa());
    expect(c.powierzchnia).toBeCloseTo(40 * 40, 3);
    const poludnie = c.boki.find((b) => b.strona === 'południe');
    expect(poludnie).toMatchObject({ sasiedztwo: 'droga', opis: 'w planie 3KDL' });
    // Boki, które są granicą działki, zachowują litery, żeby rozmowa i rysunek mówiły o tym samym.
    const polnoc = c.boki.find((b) => b.strona === 'północ');
    expect(polnoc?.id).toBe(d.boki.find((b) => b.strona === 'północ')?.id);
    expect(d.boki.some((b) => b.id === poludnie?.id)).toBe(false);
  });

  it('na granicy z zielenią tej samej działki nie trzeba się odsuwać, ale wskaźniki liczą się bez niej', () => {
    const s = strefa({
      obrys: [lokalnie(d, prostokat(-100, -20, 140, 35))],
      drogi: [],
      reszta: [{ symbol: 'ZP', udzial: 0.3 }],
    });
    const c = licz(d, { strefa: s, intensywnosc: 0.8, zabudowa: 0.5, kondygnacje: 3, miejscNaMieszkanie: 0.3 });
    expect(c.dzialka.powierzchnia).toBeCloseTo(40 * 35, 3);
    expect(c.odsuniecia.find((o) => o.powod.startsWith('linia rozgraniczająca'))?.metry).toBe(0);
    expect(c.uwagi.some((u) => u.includes('W terenie 1MN leży 1400 z 2000 m²'))).toBe(true);
  });

  it('linia zabudowy wyklucza pas od strony ulicy, także gdy załamuje się na narożniku', () => {
    const naroznik = strefa({
      obrys: [lokalnie(d, prostokat(0, 0, 40, 200))],
      drogi: [
        { symbol: 'KDL', obrys: [lokalnie(d, prostokat(-100, -20, 140, 0))] },
        { symbol: 'KDD', obrys: [lokalnie(d, prostokat(-20, 0, 0, 200))] },
      ],
      linie: [
        {
          punkty: lokalnie(d, [
            { x: 5, y: 200 },
            { x: 5, y: 8 },
          ]),
          obowiazujaca: false,
        },
        {
          punkty: lokalnie(d, [
            { x: 5, y: 8 },
            { x: 60, y: 8 },
          ]),
          obowiazujaca: false,
        },
      ],
    });
    const p = przedLinia(d, naroznik);
    expect(p.niepewne).toBe(0);
    expect(pole(p.obszar)).toBeCloseTo(40 * 8 + 5 * 42, 0);
    const c = licz(d, { strefa: naroznik, kondygnacje: 3, miejscNaMieszkanie: 0.3 });
    for (const b of c.warianty[0]?.bryly ?? []) expect(pole(przeciecie([b.rzut], p.obszar))).toBeLessThan(0.1);
    expect(c.warianty[0]?.kontrole.find((k) => k.nazwa === 'Linia zabudowy')?.status).toBe('spełnione');
  });

  it('linia w środku terenu, daleko od ulic, nie wycina połowy działki', () => {
    const s = strefa({
      obrys: [lokalnie(d, prostokat(-200, -200, 240, 260))],
      drogi: [],
      linie: [
        {
          punkty: lokalnie(d, [
            { x: -50, y: 25 },
            { x: 90, y: 25 },
          ]),
          obowiazujaca: false,
        },
      ],
    });
    const p = przedLinia(d, s);
    expect(p.obszar).toHaveLength(0);
    expect(p.niepewne).toBeGreaterThan(0);
  });

  it('symbol wybiera teren bez względu na spacje; droga i zieleń nie są terenem pod dom', () => {
    const tereny = [
      { symbol: '3 KDL', nazwa: '', obrys: [prostokat(0, 0, 10, 10)], udzial: 0.6 },
      { symbol: '12 MW/U', nazwa: '', obrys: [prostokat(0, 10, 10, 20)], udzial: 0.4 },
    ];
    const s = strefaPlanu({ symbol: '12 MW/U', tereny, linie: [] }, '12MW/U');
    expect(s).toMatchObject({ symbol: '12 MW/U', reszta: [{ symbol: '3 KDL' }], drogi: [{ symbol: '3 KDL' }] });
    expect(strefaPlanu({ symbol: undefined, tereny, linie: [] }, '5MN')).toBeUndefined();
    expect(tenSamSymbol('1.MN-U', '1MNU')).toBe(true);
    expect(niebudowlany('3 KDL')).toBeTruthy();
    expect(niebudowlany('12 MW/U')).toBeUndefined();
  });
});

describe('plomba: dobudowa do ściany stojącej w granicy', () => {
  const d = dzialka(prostokat(0, 0, 17, 31));
  const sasiad = (r: Pierscien) => ({
    rzut: [lokalnie(d, r)],
    wysokosc: 13,
    wysokoscZ: 'dane' as const,
    mieszkalny: true,
  });
  const u = { zabudowa: 0.6, wysokosc: 15, kondygnacje: 4, zielen: 0.2, miejscNaMieszkanie: 1 };

  it('znajduje ściany w granicy i nie bierze za nie budynków odsuniętych', () => {
    const s = scianyWGranicy(d, [
      sasiad(prostokat(17, 0, 30, 13)),
      sasiad(prostokat(-20, 0, -4, 13)),
      sasiad(prostokat(-3, 20, 0, 23)),
    ]);
    expect(s).toHaveLength(1);
    expect(przylega(lokalnie(d, prostokat(4, 0.5, 17, 12.5)), s[0] as (typeof s)[number])).toBe(true);
    // Nowa ściana dłuższa od ściany sąsiada nie przylega do niej na całej długości.
    expect(przylega(lokalnie(d, prostokat(4, 0.5, 17, 16)), s[0] as (typeof s)[number])).toBe(false);
  });

  it('między dwoma domami w pierzei mieści się budynek, a bez nich działka jest za wąska', () => {
    const luka = [sasiad(prostokat(17, 0, 30, 13)), sasiad(prostokat(-13, 0, 0, 13))];
    const c = licz(d, u, { otoczenie: { budynki: luka, drogi: [] } });
    const w = c.warianty[0];
    expect(w).toBeDefined();
    const szer =
      Math.max(...(w?.bryly[0]?.rzut ?? []).map((p) => p.x)) - Math.min(...(w?.bryly[0]?.rzut ?? []).map((p) => p.x));
    expect(szer).toBeCloseTo(17, 0);
    const k = w?.kontrole.find((x) => x.nazwa === 'Ściana przy ścianie sąsiada');
    expect(k?.podstawa).toContain('§ 11 ust. 3 pkt 2');
    expect(w?.bryly[0]?.slepe).toHaveLength(2);
    expect(licz(d, u).warianty).toHaveLength(0);
  });
});

describe('rysunek działki', () => {
  const d = dzialka(prostokat(0, 0, 30, 40));

  it('budynki daleko poza kadrem nie trafiają na rysunek, bo wywracały rasteryzator', async () => {
    const daleko = {
      rzut: [prostokat(-160, -190, -100, -140)],
      wysokosc: 9,
      wysokoscZ: 'dane' as const,
      mieszkalny: true,
    };
    const blisko = { ...daleko, rzut: [prostokat(-30, -10, -18, 6)] };
    const svg = rysujRzut(d, { budynki: [daleko, blisko], szerokosc: 700 });
    expect(svg.match(/fill="#eceff1"/g)).toHaveLength(1);
    expect((await svgNaPng(svg)).subarray(1, 4).toString()).toBe('PNG');
  });

  it('droga ciągnąca się kilometrami jest przycięta do kadru', async () => {
    const droga = (y: number) => ({
      linia: [
        { x: -9000, y: y - 5200 },
        { x: 0, y },
        { x: 9000, y: y + 3100 },
      ],
      nazwa: 'Długa',
      bufor: 6,
      opis: 'droga Długa',
    });
    const svg = rysujRzut(d, { drogi: [droga(-30), droga(30)], szerokosc: 700 });
    const liczby = [...svg.matchAll(/ d="([^"]+)"/g)].flatMap((m) => (m[1] as string).match(/-?\d+(?:\.\d+)?/g) ?? []);
    expect(Math.max(...liczby.map((x) => Math.abs(Number(x))))).toBeLessThan(2000);
    expect((await svgNaPng(svg)).subarray(1, 4).toString()).toBe('PNG');
  });
});

describe('gminne serwisy z planami', () => {
  const prawdziwy = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = prawdziwy;
  });
  const odpowiadaj = (f: (url: string) => [string, string, number?]) => {
    globalThis.fetch = async (w) => {
      const [tresc, typ, status = 200] = f(w instanceof Request ? w.url : String(w));
      return new Response(tresc, { status, headers: { 'content-type': typ } });
    };
  };
  const czlon = (warstwa: string, pola: string, geom: string) =>
    `<wfs:member><ms:${warstwa}><ms:msGeometry>${geom}</ms:msGeometry>${pola}</ms:${warstwa}></wfs:member>`;
  const zbior = (s: string) =>
    `<wfs:FeatureCollection xmlns:wfs="w" xmlns:ms="m" xmlns:gml="g">${s}</wfs:FeatureCollection>`;
  /** W układzie 2180 usługa podaje najpierw współrzędną północną. */
  const lista = (r: Pierscien) => r.map((p) => `${p.y} ${p.x}`).join(' ');
  const wielokat = (r: Pierscien) =>
    `<gml:Polygon><gml:exterior><gml:LinearRing><gml:posList>${lista([...r, r[0] as Pierscien[number]])}</gml:posList></gml:LinearRing></gml:exterior></gml:Polygon>`;

  it('symbol, udział działki, linie zabudowy i numer uchwały z WFS; kod 404 to inny system, a nie brak planu', async () => {
    const [x, y] = [500_000, 400_000];
    const d = dzialka(prostokat(x, y, x + 40, y + 50));
    odpowiadaj((url) => {
      if (url.includes('/999999')) return ['nie ma', 'text/html', 404];
      const w = /ms%3A(lay\d+)/.exec(url)?.[1];
      if (w === 'lay63')
        return [
          zbior(
            czlon(
              'lay63',
              '<ms:opis>Tereny dróg</ms:opis><ms:etykieta>3KDL</ms:etykieta><ms:plan_id>7</ms:plan_id>',
              wielokat(prostokat(x - 50, y - 10, x + 90, y + 10)),
            ) +
              czlon(
                'lay63',
                '<ms:opis>Mieszkalnictwo</ms:opis><ms:etykieta>1 MN</ms:etykieta><ms:plan_id>7</ms:plan_id>',
                wielokat(prostokat(x - 50, y + 10, x + 90, y + 90)),
              ),
          ),
          'text/xml',
        ];
      if (w === 'lay22')
        return [
          zbior(
            czlon(
              'lay22',
              '<ms:opis>Obowiązująca linia zabudowy</ms:opis><ms:plan_id>7</ms:plan_id>',
              `<gml:LineString><gml:posList>${lista([
                { x: x - 5, y: y + 16 },
                { x: x + 60, y: y + 16 },
              ])}</gml:posList></gml:LineString>`,
            ),
          ),
          'text/xml',
        ];
      return [
        zbior(czlon('lay10', '<ms:id>7</ms:id><ms:uchwala>XX/1/2019</ms:uchwala><ms:nazwa>plan</ms:nazwa>', '')),
        'text/xml',
      ];
    });
    const r = await rysunekWektorowy(d, '141201');
    expect(r?.tereny.map((t) => [t.symbol, Math.round(t.udzial * 100)])).toEqual([
      ['1 MN', 80],
      ['3KDL', 20],
    ]);
    expect(r?.linie[0]).toMatchObject({ obowiazujaca: true });
    expect(r?.uchwala?.numer).toBe('XX/1/2019');
    expect(await rysunekWektorowy(d, '999999')).toBeNull();
  });

  it('portal „Prawo miejscowe”: pusta strona, a adres pliku z treścią podaje jego API', async () => {
    const strona = 'https://prawomiejscowe.example.com/Urzad/document/23/Uchwala';
    const html = '<script>var config = { "InstitutionCodeName": "Urzad" }</script>';
    const pytania: string[] = [];
    const pobierz = async (url: string) => {
      pytania.push(url);
      const Files = [
        { Id: 9, TypeDescription: 'Załącznik' },
        { Id: 5, TypeDescription: 'Dokument główny' },
      ];
      return { dane: Buffer.from(JSON.stringify({ InstitutionId: 4, ActNumber: 'LXXI/828/06', Files })) };
    };
    expect(await plikiPortalu(strona, html, pobierz)).toEqual([
      { opis: 'Treść uchwały LXXI/828/06', url: 'https://prawomiejscowe.example.com/api/file/4/5' },
    ]);
    expect(pytania).toEqual(['https://prawomiejscowe.example.com/api/documents/1/details/23/null']);
    // Zwykła strona urzędu z podobnym adresem nie jest tym portalem.
    expect(await plikiPortalu(strona, '<html>BIP</html>', pobierz)).toBeNull();
  });
});

describe('czat i program czytają tę samą uchwałę', () => {
  it('różne liczby trafiają do wyniku jako rzecz do sprawdzenia', () => {
    const r = rozbieznosci({ wysokosc: 15, zabudowa: 0.6, kondygnacje: 4 }, { wysokosc: 12, zabudowa: 0.6 });
    expect(r).toEqual(['wysokość: podano 15 m, program odczytał z uchwały 12 m']);
    expect(rozbieznosci({ wysokosc: 15 }, { wysokosc: 15.05 })).toEqual([]);
  });
  it('zieleń urządzona nie udaje powierzchni biologicznie czynnej', () => {
    expect(rozbieznosci({ zielen: 0.2 }, { wysokosc: 15, zabudowa: 0.6 }).join()).toContain('Zieleń urządzona');
    expect(rozbieznosci({ zielen: 0.2 }, {})).toEqual([]);
  });
});
