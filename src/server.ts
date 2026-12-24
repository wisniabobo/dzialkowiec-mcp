import { McpServer } from '@modelcontextprotocol/server';
import { PNG } from 'pngjs';
import { z } from 'zod';
import * as A from './analiza.js';
import { dxfKoncepcji } from './cad/geodezja.js';
import { BladZrodla, sprobuj } from './data/http.js';
import { limityZTekstu } from './data/limity.js';
import { doPamieci, zaCzas, zPamieci } from './data/pamiec.js';
import { rysunekPlanu, type StanPlanistyczny } from './data/plany.js';
import { pobierzPubliczny } from './data/publiczny.js';
import { numeryStron, STRON_NARAZ, stronySkanu } from './data/skan.js';
import { pobierzTransakcje, type Transakcja } from './data/transakcje.js';
import { pobieraneUchwaly, stronyTerenu, znajdzZapisy } from './data/uchwala.js';
import { KATEGORIE, type Kategoria } from './data/zagrozenia.js';
import { CYTAT_O_CENIE, cenaGruntuDlaInwestora, przedzialCeny } from './engine/cena.js';
import type { Ustalenia, Zabudowa } from './engine/typy.js';
import { glb } from './export/glb.js';
import { ifc } from './export/ifc.js';
import { csv, geojson } from './export/plaskie.js';
import { doPuwg } from './geo/dzialka.js';
import { instrukcje } from './instrukcje.js';
import { naChlonnosc, type Parametry, saLimity, ustalenia } from './parametry.js';
import { raportPdf } from './render/pdf.js';
import { svgNaPng } from './render/png.js';
import { rzutAnalizy } from './render/rzut.js';
import { type Scena, zbudujScene } from './render/scena.js';
import * as T from './tools/tekst.js';
import { WERSJA, zasob } from './zasoby.js';

export const WIDOK = 'ui://dzialkowiec/koncepcja.html';
/** Typ MIME, po którym aplikacje rozpoznają interaktywny widok (rozszerzenie MCP Apps). */
const MIME_WIDOKU = 'text/html;profile=mcp-app';

export interface OpcjeSerwera {
  /** Zapisuje pliki raportu i zwraca ich adresy. Inaczej działa lokalnie, inaczej przez HTTP. */
  zapisz: (
    nazwa: string,
    pliki: { nazwa: string; dane: Buffer; mime: string }[],
  ) => Promise<{ nazwa: string; uri: string; mime: string }[]>;
  /** Czyta plik z komputera użytkownika. Tylko w trybie lokalnym; przez HTTP działają wyłącznie adresy https. */
  wczytajPlik?: (sciezka: string) => Promise<Buffer>;
}

type Tresc =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'resource_link'; uri: string; name: string; mimeType?: string };
type Wynik = { content: Tresc[]; isError?: boolean; _meta?: Record<string, unknown> };

const tekst = (...t: (string | false | null | undefined)[]): Wynik => ({
  content: [{ type: 'text', text: t.filter(Boolean).join('\n') }],
});
const obraz = (png: Buffer): Tresc => ({ type: 'image', data: png.toString('base64'), mimeType: 'image/png' });

/** Błąd źródła to informacja dla modelu, a nie awaria serwera. */
const bezpiecznie =
  <P>(f: (p: P) => Promise<Wynik>) =>
  async (p: P): Promise<Wynik> => {
    try {
      return await f(p);
    } catch (e) {
      if (!(e instanceof BladZrodla)) console.error(e);
      return {
        content: [
          {
            type: 'text',
            text:
              e instanceof BladZrodla
                ? e.message
                : 'Nieoczekiwany błąd narzędzia. Spróbuj ponownie albo podaj identyfikator działki.',
          },
        ],
        isError: true,
      };
    }
  };

const dzialka = z
  .string()
  .min(3)
  .max(20_000)
  .describe(
    'Jedna albo dowolnie wiele działek: 141201_1.0001.6509, 6510, 6512-6530 (zakres), 123/* (wszystkie podziały), „obręb numery”, adresy po średniku albo „szer, dł”',
  );
const zabudowa = z.enum([
  'wielorodzinna',
  'szeregowa',
  'blizniacza',
  'jednorodzinna',
  'biurowa',
  'handlowa',
  'magazynowa',
]);

const parametry = {
  zabudowa: zabudowa.default('wielorodzinna'),
  intensywnosc: z.number().positive().max(20).optional().describe('maks. nadziemna intensywność'),
  zabudowa_proc: z.number().positive().max(100).optional().describe('maks. powierzchnia zabudowy, %'),
  zielen_proc: z.number().min(0).max(100).optional().describe('min. powierzchnia biologicznie czynna, %'),
  wysokosc: z.number().positive().max(250).optional().describe('m'),
  kondygnacje: z.number().int().positive().max(60).optional(),
  parking: z.number().min(0).max(5).optional().describe('miejsc na mieszkanie'),
  parking_100m2: z
    .number()
    .min(0)
    .max(10)
    .optional()
    .describe('miejsc na 100 m² PUM albo powierzchni najmu, zamiast „parking”'),
  linia_zabudowy: z.number().min(0).max(100).optional().describe('m od granicy z drogą'),
  srodmiejska: z.boolean().optional().describe('tylko gdy plan tak mówi'),
  srednie_mieszkanie: z
    .number()
    .min(25)
    .max(500)
    .optional()
    .describe('m² mieszkania albo domu; domyślnie średnia nowych mieszkań w powiecie'),
  ile_domow: z.number().int().positive().max(500).optional().describe('najwięcej domów, np. 1 na kilku działkach'),
  parkowanie: z.enum(['auto', 'naziemne', 'podziemne']).optional(),
  parter_uslugowy: z.boolean().optional(),
  min_dzialka: z.number().positive().optional().describe('m² na dom'),
  dach: z.enum(['plaski', 'stromy', 'dowolny']).optional(),
  kat_dachu: z.string().max(12).optional().describe('stopnie, np. „30-45”'),
  okap: z.number().positive().max(60).optional().describe('m, najwyższy okap'),
  w_poddaszu: z.boolean().optional().describe('ostatnia z podanych kondygnacji tylko w poddaszu'),
  jeden_dom: z.boolean().optional().describe('plan pozwala na jeden dom na działce'),
  min_front: z.number().positive().max(200).optional().describe('m, front nowej działki'),
  elewacja: z.number().positive().max(300).optional().describe('m, najdłuższa elewacja frontowa'),
  bez_podziemia: z.boolean().optional(),
  symbol: z
    .string()
    .max(24)
    .optional()
    .describe('teren planu, np. 12MN: gdy urząd go nie podaje albo działka leży w kilku'),
  istniejace: z.enum(['zostaja', 'rozbiorka']).optional().describe('co z budynkami, które już stoją na działce'),
  droga_od_boku: z.string().max(20).optional().describe('litery boków, np. „A,C”'),
  w_granicy: z.string().max(20).optional().describe('litery boków, przy których plan pozwala budować w granicy'),
};
export const schematParametrow = z.object(parametry);
export async function znajdz(q: string): Promise<A.Teren> {
  const t = await A.odszukaj(q);
  if ('kandydaci' in t)
    throw new BladZrodla(
      'Wyszukiwanie',
      `${t.opis}. Podaj identyfikator: ${t.kandydaci.map((k) => `${k.id} (${k.gmina}, pow. ${k.powiat})`).join('; ')}`,
      300,
    );
  return A.wczytaj(t.wybor);
}

/** Limity odczytane z uchwały dla terenu działki; null, gdy się nie dało albo trwa to dłużej niż `czekaj` ms. */
async function zUchwaly(
  t: A.Teren,
  s: StanPlanistyczny,
  zabudowa: Zabudowa,
  symbol: string | undefined,
  czekaj: number,
): Promise<A.LimityPlanu | null> {
  const czytaj = () => sprobuj(A.limityZUchwaly(s, zabudowa, symbol));
  const x = await zaCzas(`limity|${t.nazwa}|${zabudowa}|${symbol ?? ''}`, czytaj, czekaj);
  return x?.dane.ok ? x.dane.dane : null;
}

/**
 * Czat nie podał limitów. Przy planie miejscowym sięgamy po uchwałę, a strefa planu ogólnego wchodzi w grę tylko
 * wtedy, gdy planu miejscowego nie ma, bo to on wiąże przy pozwoleniu.
 */
async function limityBezPodania(
  t: A.Teren,
  s: StanPlanistyczny,
  zabudowa: Zabudowa,
  symbol: string | undefined,
): Promise<{ ustalenia: Ustalenia; opis?: string }> {
  if (s.mpzp.jest !== false) {
    const z = await zUchwaly(t, s, zabudowa, symbol, 25_000);
    if (z?.zakaz)
      throw new BladZrodla(
        'Chłonność',
        `nie liczę, bo uchwała zakazuje stawiania budynków na terenie ${z.symbol}: „${z.zakaz}” (${z.url}). Przeczytaj ten zapis przez czytaj_uchwale i powiedz o nim użytkownikowi. Gdy zakaz nie obejmuje tej działki albo użytkownik i tak chce zobaczyć koncepcję, podaj limity w parametrach`,
        409,
      );
    if (z)
      return {
        ustalenia: A.ustaleniaZLimitow(z, zabudowa, t.dzialka.powierzchnia),
        opis: `uchwała dla terenu ${z.symbol}, odczyt automatyczny, do sprawdzenia z tekstem: ${z.url}`,
      };
  }
  if (s.mpzp.symbol && s.bledy.length)
    throw new BladZrodla(
      'Chłonność',
      `teren ${s.mpzp.symbol} jest znany, ale rejestr z linkami do uchwał teraz nie odpowiada (${s.bledy[0]}). Ponów to wywołanie za minutę albo znajdź uchwałę w internecie i przeczytaj ją przez czytaj_uchwale`,
      503,
    );
  // Wynik bez limitów wyglądałby jak odpowiedź, a byłby zgadywaniem: plan może tu dopuszczać dwa piętra albo sam trawnik.
  if (s.mpzp.jest || s.mpzp.rysunek)
    throw new BladZrodla(
      'Chłonność',
      `nie liczę na ślepo, bo działka jest na rysunku planu miejscowego, a jego limitów nie znam. ${T.ostrzezenieTerenu(s.mpzp.symbol) || 'Odczytaj symbol terenu z rysunku (sprawdz_plan) i limity z uchwały (czytaj_uchwale), a potem podaj choć jeden: intensywność, powierzchnię zabudowy, wysokość albo liczbę kondygnacji.'} Gdy użytkownik chce szacunku bez planu, podaj liczbę kondygnacji jako założenie i nazwij ją założeniem`,
      409,
    );
  const z0 = A.limityZPlanuOgolnego(s);
  if (!z0) return { ustalenia: {} };
  return {
    ustalenia: Object.fromEntries(Object.entries(z0.ustalenia).filter(([, v]) => v !== undefined)),
    opis: `${z0.opis}; to górna granica, a nie zapis planu miejscowego`,
  };
}

const metry = (v: number) => `${T.pl(v, 2)} m`;
const LICZBY: [keyof Ustalenia, string, (v: number) => string][] = [
  ['intensywnosc', 'intensywność', (v) => T.pl(v, 2)],
  ['zabudowa', 'powierzchnia zabudowy', T.proc],
  ['zielen', 'powierzchnia biologicznie czynna', T.proc],
  ['wysokosc', 'wysokość', metry],
  ['kondygnacje', 'kondygnacje', String],
  ['miejscNaMieszkanie', 'miejsca na mieszkanie', (v) => T.pl(v, 2)],
  ['miejscNa100m2', 'miejsca na 100 m²', (v) => T.pl(v, 2)],
  ['okap', 'okap', metry],
];
/** Czat i program czytają tę samą uchwałę osobno. Gdy wychodzą im różne liczby, ktoś się pomylił i trzeba to powiedzieć. */
export function rozbieznosci(podane: Ustalenia, zPlanu: Ustalenia): string[] {
  const rozne = LICZBY.flatMap(([k, nazwa, zapis]) => {
    const [a, b] = [podane[k], zPlanu[k]];
    return typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) > 0.01 * Math.max(a, b)
      ? [`${nazwa}: podano ${zapis(a)}, program odczytał z uchwały ${zapis(b)}`]
      : [];
  });
  if (podane.zielen !== undefined && zPlanu.zielen === undefined && Object.keys(zPlanu).length > 1)
    rozne.push(
      `powierzchnia biologicznie czynna: podano ${T.proc(podane.zielen)}, a program jej w uchwale nie znalazł. „Zieleń urządzona” to nie to samo; bez zapisu planu obowiązuje minimum z przepisów`,
    );
  return rozne;
}

/** Czego nie podano w rozmowie, a jest w uchwale: te limity też wiążą, więc nie wolno ich pominąć. */
async function dolozZUchwaly(
  t: A.Teren,
  s: StanPlanistyczny,
  zabudowa: Zabudowa,
  symbol: string | undefined,
  podane: Ustalenia,
): Promise<{ ustalenia: Ustalenia; opis: string }> {
  const z = s.mpzp.jest === false ? null : await zUchwaly(t, s, zabudowa, symbol, 8000);
  const zPlanu = z ? A.ustaleniaZLimitow(z, zabudowa, t.dzialka.powierzchnia) : {};
  const nowe = Object.fromEntries(
    Object.entries(zPlanu).filter(([k, v]) => v !== undefined && podane[k as keyof Ustalenia] === undefined),
  ) as Ustalenia;
  // Parking na mieszkanie i na 100 m² to dwa sposoby liczenia tego samego.
  if (podane.miejscNa100m2 !== undefined) delete nowe.miejscNaMieszkanie;
  if (podane.miejscNaMieszkanie !== undefined) delete nowe.miejscNa100m2;
  const ile = Object.keys(nowe).length;
  const rozne = rozbieznosci(podane, zPlanu);
  return {
    ustalenia: { ...nowe, ...podane },
    opis: [
      'podane w rozmowie',
      z && ile > 0 && `resztę dołożono z uchwały dla terenu ${z.symbol} (${z.url}); podany parametr ma pierwszeństwo`,
      z?.zakaz && `UWAGA: uchwała zakazuje tu stawiania budynków: „${z.zakaz}”`,
      rozne.length && `DO SPRAWDZENIA w tekście uchwały: ${rozne.join('; ')}`,
    ]
      .filter(Boolean)
      .join('; '),
  };
}

export async function policzDla(t: A.Teren, p: Parametry): Promise<A.Analiza> {
  let u = ustalenia(p);
  let zrodlo: string | undefined;
  const plan = await sprobuj(A.plan(t));
  if (plan.ok) {
    const { mpzp } = plan.dane;
    const strefa = A.strefaPlanu(mpzp, p.symbol);
    const naDzialce = (mpzp.tereny ?? []).filter((x) => x.udzial > 0.01);
    if (p.symbol && !strefa && naDzialce.length)
      throw new BladZrodla(
        'Chłonność',
        `terenu ${p.symbol} nie ma na tej działce. Według rysunku planu leży ona w: ${naDzialce.map((x) => `${x.symbol} (${T.proc(x.udzial)})`).join(', ')}`,
        400,
      );
    const symbol = p.symbol ?? mpzp.symbol;
    const zabudowa = p.zabudowa as Zabudowa;
    const z = saLimity(u)
      ? await dolozZUchwaly(t, plan.dane, zabudowa, symbol, u)
      : await limityBezPodania(t, plan.dane, zabudowa, symbol);
    u = { ...z.ustalenia, ...u, ...(strefa ? { strefa } : {}) };
    zrodlo = z.opis;
  }
  const a = A.policz(t, naChlonnosc(p, u), zrodlo);
  // Przez HTTP kolejne pytanie o tę samą analizę może trafić do innego procesu, więc przepis na nią zostaje na dysku.
  for (const x of [a, ...a.pozostale])
    void doPamieci(`analiza:${x.id}`, { dzialka: x.teren.nazwa, parametry: p, ustalenia: u, zrodlo } satisfies Przepis);
  return a;
}

/** Wszystko, czego trzeba, żeby policzyć tę samą analizę jeszcze raz. */
interface Przepis {
  dzialka: string;
  parametry: Parametry;
  ustalenia: Ustalenia;
  zrodlo?: string;
}

/**
 * Uchwała potrafi mieć 30 MB i iść z serwera urzędu pół minuty, więc pobieramy ją, zanim czat o nią poprosi.
 * Najwyżej dwie naraz, żeby wspólny serwer nie zapchał się plikami.
 */
function uprzedzUchwale(p: StanPlanistyczny, lista: A.ZrodloUchwaly[]): void {
  const { symbol, jest } = p.mpzp;
  if (!symbol || jest === false || !lista.length || pobieraneUchwaly() >= 2) return;
  void A.zapisyTerenu(lista, symbol).catch(() => undefined);
}

export async function rzutPng(a: A.Analiza, wariant = 0, szerokosc = 760): Promise<Buffer> {
  return svgNaPng(rzutSvg(a, wariant, szerokosc));
}
export const rzutSvg = (a: A.Analiza, wariant = 0, szerokosc = 760): string => rzutAnalizy(a, wariant, { szerokosc });

const dataMiesiecyTemu = (n: number): string => {
  const d = new Date();
  d.setMonth(d.getMonth() - n);
  return d.toISOString().slice(0, 10);
};

const TYDZIEN = 7 * 24 * 3_600_000;

async function znanaAnaliza(id: string): Promise<A.Analiza> {
  const a = A.analiza(id);
  if (a) return a;
  const z = await zPamieci<Przepis>(`analiza:${id.toLowerCase()}`, TYDZIEN);
  if (!z) throw new BladZrodla('Analiza', `nie ma ${id} w pamięci. Policz ją ponownie przez policz_chlonnosc`, 404);
  return A.policz(await znajdz(z.dzialka), naChlonnosc(z.parametry, z.ustalenia), z.zrodlo);
}

const MAKS_DXF = 40 * 1024 * 1024;

/** Rysunek z dysku (tylko lokalnie) albo spod publicznego adresu. */
async function wczytajRysunek(plik: string, zDysku: OpcjeSerwera['wczytajPlik']): Promise<Buffer> {
  if (/^https?:/i.test(plik)) return (await pobierzPubliczny(plik, 'Rysunek')).dane;
  if (!zDysku) throw new BladZrodla('Rysunek', 'ten serwer czyta tylko pliki spod adresu https', 400);
  if (!/\.dxf$/i.test(plik)) throw new BladZrodla('Rysunek', 'podaj plik z rozszerzeniem .dxf', 400);
  const dane = await zDysku(plik).catch(() => {
    throw new BladZrodla('Rysunek', `nie mogę otworzyć pliku ${plik}`, 404);
  });
  if (dane.length > MAKS_DXF) throw new BladZrodla('Rysunek', 'plik ma ponad 40 MB', 413);
  return dane;
}

export interface OpcjePlikow {
  wniosek?: string;
  /** Wzmianka o AI w stopkach plików. */
  stopkaAi?: boolean;
  /** Osobny arkusz z orientacyjnym przedziałem ceny. */
  szacunekCeny?: boolean;
  /** Tylko wybrane pliki. Bez raportu PDF nie trzeba pytać rejestrów. */
  tylko?: string[];
}

/** Kolejne promienie szukania podobnych transakcji [m]: im dalej, tym gorsze porównanie, więc od najbliższych. */
const PROMIENIE_CEN = [1500, 3000, 6000];

/** Transakcje z najmniejszego promienia, w którym jest dość podobnych działek do podania przedziału. */
async function transakcjeDoCeny(t: A.Teren, odDaty: string) {
  let wynik: { lista: Transakcja[]; promien: number } = { lista: [], promien: 0 };
  for (const promien of PROMIENIE_CEN) {
    const punkt = doPuwg(t.dzialka, { x: 0, y: 0 });
    wynik = { lista: await pobierzTransakcje({ punkt, rodzaj: 'dzialki', promien, odDaty }), promien };
    if (przedzialCeny(wynik.lista, t.dzialka.powierzchnia)) break;
  }
  return wynik;
}

/** Komplet plików dla jednej analizy. Brak któregoś źródła nie zatrzymuje raportu. */
export async function plikiRaportu(
  a: A.Analiza,
  o: OpcjePlikow = {},
): Promise<{ nazwa: string; dane: Buffer; mime: string }[]> {
  const podpis = T.zastrzezenie(o.stopkaAi);
  const chce = (n: string) => !o.tylko || o.tylko.includes(n);
  const w = a.wynik.warianty[0];
  const scena = zbudujScene(a, podpis);
  const model3d = async () =>
    (await zasob('widok.html'))
      .toString('utf8')
      .replace('/*SCENA*/', () => `window.__SCENA__=${JSON.stringify(scena).replaceAll('<', '\\u003c')}`);
  const plik = (nazwa: string, dane: string | Buffer, mime: string) => ({
    nazwa,
    dane: Buffer.isBuffer(dane) ? dane : Buffer.from(dane),
    mime,
  });
  const pliki: [string, string, () => string | Buffer | Promise<string | Buffer>][] = [
    ['raport.pdf', 'application/pdf', () => pdfRaportu(a, scena, podpis, o)],
    ...((w
      ? [
          ['model-3d.html', 'text/html; charset=utf-8', model3d],
          ['koncepcja.dxf', 'image/vnd.dxf', () => Buffer.from(dxfKoncepcji(scena))],
          ['koncepcja.ifc', 'application/x-step', () => ifc(a, w, podpis)],
          ['koncepcja.glb', 'model/gltf-binary', () => glb(a, w, podpis)],
          ['koncepcja.geojson', 'application/geo+json', () => geojson(a, w, podpis)],
          ['zestawienie.csv', 'text/csv; charset=utf-8', () => csv(a, podpis)],
        ]
      : []) as [string, string, () => string | Buffer | Promise<string | Buffer>][]),
  ];
  return Promise.all(pliki.filter(([n]) => chce(n)).map(async ([n, mime, f]) => plik(n, await f(), mime)));
}

async function pdfRaportu(a: A.Analiza, scena: Scena, podpis: string, o: OpcjePlikow): Promise<Buffer> {
  const t = a.teren;
  const odDaty = dataMiesiecyTemu(24);
  const czytaj = A.plan(t);
  const [plan, zagrozenia, transakcje, rysunek] = await Promise.all([
    czytaj,
    A.zagrozenia(t, czytaj),
    o.szacunekCeny ? sprobuj(transakcjeDoCeny(t, odDaty)) : null,
    czytaj.then((p) => (p.mpzp.rysunek ? sprobuj(rysunekPlanu(t.dzialka)) : null)),
  ]);
  return raportPdf({
    a,
    scena,
    plan,
    zagrozenia,
    rysunekPlanu: rysunek?.ok && rysunek.dane ? rysunek.dane.png : undefined,
    wniosek: o.wniosek,
    transakcje: o.szacunekCeny
      ? { odDaty, ...(transakcje?.ok ? transakcje.dane : { lista: [], promien: PROMIENIE_CEN.at(-1) as number }) }
      : undefined,
    zastrzezenie: podpis,
    data: new Date(),
  });
}

/** Tyle czekamy na duży plik, zanim poprosimy o ponowienie; część programów zrywa wywołanie po minucie. */
const CZEKANIE = 45_000;

const INACZEJ =
  'Otwórz ten adres w przeglądarce i wgraj plik do rozmowy albo wklej paragraf o terenie, a czat odczyta limity z niego.';

const opisUchwal = (u: A.ZrodloUchwaly[]): string | false => {
  if (!u.length) return false;
  const datowane = u.filter((x) => x.od).length;
  return [
    `Uchwały${datowane > 1 ? ' (plan był zmieniany; nowsza ma pierwszeństwo w tym, co zmienia)' : ''}:`,
    ...u.slice(0, 5).map((x) => `- ${x.tytul.slice(0, 150)}${x.od ? ` (od ${x.od})` : ''}: ${x.url}`),
  ].join('\n');
};

/** Skan uchwały: czat czyta strony wzrokiem i sam szuka właściwego paragrafu. */
async function pokazSkan(url: string, symbol: string | undefined, strony?: string): Promise<Wynik> {
  const { dane } = await pobierzPubliczny(url);
  if (dane.toString('latin1', 0, 5) !== '%PDF-')
    throw new BladZrodla('Uchwała', 'strony można pokazać tylko z pliku PDF', 415);
  const s = await stronySkanu(dane, numeryStron(strony));
  if (!s.strony.length)
    throw new BladZrodla('Uchwała', `na tych stronach nie ma obrazu (plik ma ${s.razem} str.). ${INACZEJ}`, 404);
  const w = tekst(
    `Źródło: ${url} (skan, ${s.razem} str.). Poniżej strony ${s.strony.map((x) => x.nr).join(', ')}.`,
    `Program nie czyta skanów, więc odczytaj je sam${symbol ? ` i znajdź zapisy o terenie ${symbol}` : ''}: wysokość, intensywność, powierzchnia zabudowy, zieleń, parking. Kolejne strony pokaże parametr „strony”, najwyżej ${STRON_NARAZ} naraz.`,
    'Przepisz tylko liczby, które widać wyraźnie. Czego nie da się odczytać, tego nie zgaduj: napisz o tym i skieruj po wypis z planu do gminy.',
  );
  for (const x of s.strony) w.content.push(obraz(x.png));
  return w;
}

export function utworzSerwer(o: OpcjeSerwera): McpServer {
  const s = new McpServer(
    {
      name: 'dzialkowiec',
      title: 'Działkowiec',
      version: WERSJA,
      websiteUrl: 'https://github.com/wisniabobo/dzialkowiec-mcp',
    },
    { instructions: instrukcje() },
  );
  const odczyt = { readOnlyHint: true, openWorldHint: true } as const;

  s.registerTool(
    'analizuj_dzialke',
    {
      title: 'Analiza działki',
      description:
        'Pierwszy krok: położenie, wymiary, stan planistyczny i droga do pozwolenia, 16 zagrożeń w skrócie. Bez obliczania PUM.',
      inputSchema: z.object({ dzialka }),
      annotations: odczyt,
    },
    bezpiecznie(async (p: { dzialka: string }) => {
      const t = await znajdz(p.dzialka);
      const czytaj = A.plan(t);
      const [plan, zag, uchwaly, rys] = await Promise.all([
        czytaj,
        A.zagrozenia(t, czytaj),
        czytaj.then(A.uchwaly),
        czytaj.then((x) => (x.mpzp.rysunek && !x.mpzp.symbol ? sprobuj(rysunekPlanu(t.dzialka)) : null)),
      ]);
      uprzedzUchwale(plan, uchwaly);
      const w = tekst(
        T.opisDzialki(t),
        '',
        T.opisPlanu(plan),
        T.ostrzezenieTerenu(plan.mpzp.symbol),
        opisUchwal(uchwaly) || (plan.mpzp.jest !== false && plan.mpzp.rysunek && T.gdzieUchwala(plan, t)),
        T.opisCzasuPozwolenia(t.ewid[0]?.id),
        '',
        T.opisZagrozen(zag),
        T.nieSprawdzone(),
        t.uwagi.length > 0 && `Zastrzeżenia: ${t.uwagi.join(' ')}`,
        rys?.ok && rys.dane && T.ODCZYTAJ_RYSUNEK,
        plan.mpzp.jest !== false &&
          `Dalej: ${uchwaly.length ? 'czytaj_uchwale z linkiem i symbolem' : 'limity z uchwały'}, potem policz_chlonnosc z tymi limitami.`,
      );
      if (rys?.ok && rys.dane) w.content.push(obraz(PNG.sync.write(rys.dane.png)));
      return w;
    }),
  );

  s.registerTool(
    'sprawdz_plan',
    {
      title: 'Plan miejscowy i ogólny',
      description:
        'Rysunek planu z czerwonym obrysem działki (odczytaj z niego symbol terenu i linie zabudowy) oraz linki do uchwał.',
      inputSchema: z.object({ dzialka, rysunek: z.boolean().default(true) }),
      annotations: odczyt,
    },
    bezpiecznie(async (p: { dzialka: string; rysunek: boolean }) => {
      const t = await znajdz(p.dzialka);
      const plan = await A.plan(t);
      const [rys, uchwaly] = await Promise.all([
        p.rysunek && plan.mpzp.rysunek !== false ? sprobuj(rysunekPlanu(t.dzialka)) : null,
        A.uchwaly(plan),
      ]);
      const strony = plan.mpzp.akty.flatMap((a) => (a.obowiazuje && a.strona ? [a.strona] : [])).slice(0, 3);
      const atr = Object.entries(plan.mpzp.atrybuty)
        .filter(
          ([k, v]) => v && v.length < 160 && !/shape|objectid|gdb|^f?id$|gml|geom|http|organiz|wersj/i.test(k + v),
        )
        .slice(0, 10);
      const jestRysunek = !!rys?.ok && !!rys.dane;
      const w = tekst(
        T.naglowekDzialki(t),
        T.opisPlanu(plan),
        T.ostrzezenieTerenu(plan.mpzp.symbol),
        atr.length > 0 && `Dane z urzędu: ${atr.map(([k, v]) => `${k}: ${v}`).join('; ')}`,
        opisUchwal(uchwaly),
        plan.pog?.uchwala && `Plan ogólny: ${plan.pog.uchwala}`,
        strony.length > 0 && `Rejestr Urbanistyczny: ${strony.join(' ')}`,
        jestRysunek
          ? plan.mpzp.symbol
            ? `Rysunek poniżej, działka w czerwonym obrysie, północ u góry. Sprawdź na nim, czy cała działka leży w terenie ${plan.mpzp.symbol}, gdzie biegną linie zabudowy i strefy.`
            : T.ODCZYTAJ_RYSUNEK
          : plan.mpzp.jest
            ? 'Gmina nie udostępnia rysunku planu. Poproś w urzędzie o wypis i wyrys.'
            : null,
        uchwaly.length > 0
          ? 'Dalej: czytaj_uchwale z linkiem i symbolem.'
          : plan.mpzp.jest !== false && jestRysunek && T.gdzieUchwala(plan, t),
      );
      if (jestRysunek) w.content.push(obraz(PNG.sync.write((rys.dane as { png: PNG }).png)));
      return w;
    }),
  );

  s.registerTool(
    'czytaj_uchwale',
    {
      title: 'Zapisy uchwały dla terenu',
      description:
        'Wyciąga z uchwały planu (PDF lub strona) zapisy dla symbolu i zasady parkowania, z limitami do sprawdzenia. Skan oddaje jako obrazy stron.',
      inputSchema: z.object({
        url: z.string().max(600),
        symbol: z.string().max(24).optional().describe('np. 14MU'),
        strony: z.string().max(20).optional().describe('tylko skan: strony do pokazania, np. „6-8”'),
      }),
      annotations: odczyt,
    },
    bezpiecznie(async (p: { url: string; symbol?: string; strony?: string }) => {
      if (p.strony) return pokazSkan(p.url, p.symbol, p.strony);
      const x = await zaCzas(`${p.url}|${p.symbol}`, () => sprobuj(znajdzZapisy(p.url, p.symbol)), CZEKANIE);
      if (!x)
        return tekst('Plik z uchwałą jest duży i jeszcze się pobiera. Wywołaj to samo narzędzie za około pół minuty.');
      const r = x.dane;
      if (!r.ok) throw new BladZrodla('Uchwała', `${r.blad.replace(/^Uchwała: /, '')}. ${INACZEJ}`, 502);
      const { u, w, zmiany, skan, pominiete } = r.dane;
      if (!w.znaleziono && skan && !w.tresc) return pokazSkan(skan.url, p.symbol);
      const z0 = A.zabudowaZSymbolu(p.symbol) ?? 'wielorodzinna';
      // Uszkodzony tekst wskazuje, na której stronie szukać, ale liczby trzeba odczytać z jej obrazu.
      const strony = u.uszkodzony && p.symbol ? stronyTerenu(u, w, p.symbol) : [];
      const obrazy = strony.length
        ? await sprobuj(pobierzPubliczny(u.url).then((x) => stronySkanu(x.dane, strony)))
        : null;
      const widac = obrazy?.ok ? obrazy.dane.strony : [];
      const wynik = tekst(
        `Źródło: ${u.url}${u.strony ? ` (${u.strony} str.)` : ''}`,
        p.symbol &&
          !w.znaleziono &&
          `Program nie znalazł paragrafu o terenie ${p.symbol}. Symbole w tekście: ${w.symbole.join(', ') || 'brak'}. Przeczytaj fragmenty niżej; jeśli nie ma w nich tego terenu, napisz to wprost i skieruj po wypis do gminy.`,
        u.projekt &&
          'UWAGA: to PROJEKT uchwały, a nie obowiązujący plan. Liczby mogły się zmienić przed głosowaniem, więc nie licz z nich PUM bez potwierdzenia w obowiązującym tekście.',
        u.uszkodzony &&
          `UWAGA: tekst tej uchwały powstał ze skanu i ma przekręcone znaki, także w liczbach. Program nie odczytał z niego limitów. ${
            widac.length
              ? `Odczytaj je z obrazów stron ${widac.map((x) => x.nr).join(', ')} pod tekstem; dalsze pokaże parametr „strony”.`
              : 'Stron tego pliku nie da się pokazać jako obrazów. Podaj użytkownikowi link i poproś, żeby wgrał plik PDF do rozmowy: wtedy odczytasz go wzrokiem. Nie bierz liczb z tekstu niżej.'
          }`,
        (u.projekt || !w.znaleziono) &&
          pominiete.length > 0 &&
          `Nie udało się pobrać: ${pominiete.map((x) => `${x.url} (${x.powod.replace(/^Uchwała: /, '')})`).join('; ')}. ${INACZEJ}`,
        p.symbol && w.znaleziono && !u.uszkodzony && T.opisOdczytu(limityZTekstu(w, z0, p.symbol), p.symbol),
        w.tresc || `W tekście nie ma zapisów o parametrach zabudowy. ${INACZEJ}`,
        zmiany.length > 0 && `Plan był zmieniany. Sprawdź też: ${zmiany.map((f) => `${f.opis}: ${f.url}`).join('; ')}`,
        !w.znaleziono &&
          u.pliki.length > 0 &&
          `Pliki na stronie:\n${u.pliki.map((f) => `- ${f.opis}: ${f.url}`).join('\n')}`,
      );
      for (const x of widac) wynik.content.push(obraz(x.png));
      return wynik;
    }),
  );

  s.registerTool(
    'policz_chlonnosc',
    {
      title: 'Chłonność i koncepcja 3D',
      description:
        'Liczy PUM, mieszkania, parking i zieleń dla konkretnego układu budynków zgodnego z WT 2026, w wariantach, i pokazuje model 3D. Podaj limity z planu lub WZ.',
      inputSchema: z.object({
        dzialka,
        ...parametry,
        rysunek: z.boolean().optional().describe('dołącz obraz rzutu, gdy klient nie pokazuje widoku 3D'),
      }),
      annotations: { ...odczyt, idempotentHint: true },
      _meta: { ui: { resourceUri: WIDOK }, 'ui/resourceUri': WIDOK },
    },
    bezpiecznie(async (p: Parametry & { dzialka: string; rysunek?: boolean }) => {
      const t = await znajdz(p.dzialka);
      const a = await policzDla(t, p);
      const w = tekst(T.opisChlonnosci(a), t.uwagi.length > 0 && `Dane: ${t.uwagi.join(' ')}`);
      if (p.rysunek && a.wynik.warianty.length) {
        // Obliczenia są ważniejsze od obrazka: gdy rysunek się nie uda, liczby i tak mają dotrzeć.
        const png = await rzutPng(a).catch((e: unknown) => console.error(e));
        if (png) w.content.push(obraz(png));
      }
      w._meta = { scena: zbudujScene(a), zapytanie: p };
      return w;
    }),
  );

  s.registerTool(
    'sprawdz_projekt',
    {
      title: 'Sprawdź rysunek architekta (DXF)',
      description:
        'Wczytuje DXF z obrysem budynków (PL-2000 lub PUWG 1992) i sprawdza odległości, wskaźniki, słońce i PUM przy limitach z policz_chlonnosc.',
      inputSchema: z.object({
        analiza: z.string().max(12).describe('identyfikator z policz_chlonnosc'),
        plik: z
          .string()
          .min(3)
          .max(1000)
          .describe(o.wczytajPlik ? 'ścieżka na tym komputerze albo adres https' : 'adres https pliku'),
        warstwa: z.string().max(100).optional().describe('warstwa z obrysem budynku'),
        kondygnacje: z.number().int().positive().max(60).optional(),
      }),
      annotations: odczyt,
      _meta: { ui: { resourceUri: WIDOK }, 'ui/resourceUri': WIDOK },
    },
    bezpiecznie(async (p: { analiza: string; plik: string; warstwa?: string; kondygnacje?: number }) => {
      const a = await znanaAnaliza(p.analiza);
      const dane = await wczytajRysunek(p.plik, o.wczytajPlik);
      const { ocena, projekt } = A.ocenRysunek(a, dane, { warstwa: p.warstwa, kondygnacje: p.kondygnacje });
      const w = tekst(T.opisProjektu(ocena, projekt, a));
      w._meta = { scena: zbudujScene(ocena) };
      return w;
    }),
  );

  s.registerTool(
    'sprawdz_zagrozenia',
    {
      title: 'Zagrożenia szczegółowo',
      description:
        'Dla wybranych kategorii: fakt, skutek dla budowy, co zrobić i źródło. Bez zakresu sprawdza wszystkie.',
      inputSchema: z.object({
        dzialka,
        zakres: z.array(z.enum(Object.keys(KATEGORIE) as [Kategoria, ...Kategoria[]])).optional(),
      }),
      annotations: odczyt,
    },
    bezpiecznie(async (p: { dzialka: string; zakres?: Kategoria[] }) => {
      const t = await znajdz(p.dzialka);
      const zPlanem = !p.zakres || p.zakres.includes('grunty');
      const zag = await A.zagrozenia(t, zPlanem ? A.plan(t) : null, p.zakres);
      return tekst(T.naglowekDzialki(t), T.opisZagrozen(zag, true), !p.zakres && T.nieSprawdzone());
    }),
  );

  s.registerTool(
    'transakcje_w_okolicy',
    {
      title: 'Ceny transakcyjne',
      description:
        'Surowe transakcje działek lub mieszkań z Rejestru Cen Nieruchomości wokół działki. Na prośbę: bardzo orientacyjny przedział ceny.',
      inputSchema: z.object({
        dzialka,
        rodzaj: z.enum(['dzialki', 'lokale']).default('dzialki'),
        promien: z.number().int().min(200).max(5000).default(1500).describe('m'),
        miesiecy: z.number().int().min(3).max(60).default(24),
        ile: z.number().int().min(5).max(60).default(20),
        szacunek: z.boolean().optional().describe('dodaj przedział ceny; tylko gdy użytkownik o niego prosi'),
        inwestor: z
          .object({
            powierzchnia: z.number().positive().describe('m² do sprzedania, np. PUM'),
            cena_m2: z.number().positive().describe('zł, cena sprzedaży'),
            koszt_m2: z.number().positive().describe('zł, pełny koszt budowy'),
            marza_proc: z.number().min(0).max(60).default(20),
          })
          .optional()
          .describe('ile najwyżej można dać za grunt przy liczbach podanych przez użytkownika'),
      }),
      annotations: odczyt,
    },
    bezpiecznie(
      async (p: {
        dzialka: string;
        rodzaj: 'dzialki' | 'lokale';
        promien: number;
        miesiecy: number;
        ile: number;
        szacunek?: boolean;
        inwestor?: { powierzchnia: number; cena_m2: number; koszt_m2: number; marza_proc: number };
      }) => {
        const t = await znajdz(p.dzialka);
        const odDaty = dataMiesiecyTemu(p.miesiecy);
        const tr = await pobierzTransakcje({
          punkt: doPuwg(t.dzialka, { x: 0, y: 0 }),
          rodzaj: p.rodzaj,
          promien: p.promien,
          odDaty,
        });
        const i = p.inwestor;
        return tekst(
          T.opisTransakcji(tr, p.rodzaj === 'dzialki' ? 'działki' : 'mieszkania', p.promien, odDaty, p.ile),
          p.szacunek && p.rodzaj === 'dzialki' && T.opisCeny(przedzialCeny(tr, t.dzialka.powierzchnia), t),
          i &&
            T.opisInwestora(
              i,
              cenaGruntuDlaInwestora({
                powierzchnia: i.powierzchnia,
                cenaM2: i.cena_m2,
                kosztM2: i.koszt_m2,
                marza: i.marza_proc / 100,
              }),
            ),
          (p.szacunek || i) && CYTAT_O_CENIE,
        );
      },
    ),
  );

  s.registerTool(
    'przygotuj_raport',
    {
      title: 'Raport i pliki CAD',
      description:
        'Tworzy raport PDF (plan w skali, warianty, zagrożenia), model 3D oraz pliki DXF, IFC, GLB, GeoJSON i CSV. Użyj po policz_chlonnosc.',
      inputSchema: z.object({
        analiza: z.string().max(12).describe('identyfikator z policz_chlonnosc'),
        wniosek: z
          .string()
          .max(4000)
          .optional()
          .describe('Twoje podsumowanie dla klienta, prostym językiem; trafi na początek raportu'),
        szacunek_ceny: z.boolean().optional().describe('arkusz z bardzo orientacyjną ceną; tylko na prośbę'),
        stopka_ai: z.boolean().optional().describe('false usuwa z plików wzmiankę o AI'),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    bezpiecznie(async (p: { analiza: string; wniosek?: string; szacunek_ceny?: boolean; stopka_ai?: boolean }) => {
      const a = await znanaAnaliza(p.analiza);
      const pliki = await plikiRaportu(a, {
        wniosek: p.wniosek,
        szacunekCeny: p.szacunek_ceny,
        stopkaAi: p.stopka_ai,
      });
      const nazwa = `${a.teren.ewid[0]?.id.replace(/[^\w.-]/g, '-') ?? 'dzialka'}_${a.id}`;
      const zapisane = await o.zapisz(nazwa, pliki);
      const w = tekst(
        `Gotowe pliki dla ${a.teren.nazwa}:`,
        ...zapisane.map((f) => `- ${f.nazwa}: ${f.uri}`),
        'DXF otworzysz bez AutoCAD-a, np. w darmowym LibreCAD albo QCAD; model-3d.html w każdej przeglądarce.',
      );
      return w;
    }),
  );

  s.registerPrompt(
    'analiza_dzialki',
    {
      title: 'Pełna analiza działki',
      description: 'Od planu i zagrożeń po PUM, koncepcję i listę pytań przed zakupem',
      argsSchema: z.object({
        dzialka: z.string().describe('identyfikator działki albo adres'),
        cel: z.string().optional().describe('np. „blok na sprzedaż”, „dom dla rodziny”'),
      }),
    },
    ({ dzialka: d, cel }) => ({
      messages: [
        {
          role: 'user' as const,
          content: {
            type: 'text' as const,
            text: `Sprawdź działkę ${d}${cel ? ` pod cel: ${cel}` : ''} tak, jak zrobiłby to architekt przed moim zakupem.
Zacznij od jednozdaniowego wniosku: kupować, negocjować czy odpuścić, i dlaczego. Potem: co mówi plan, co można zbudować (PUM, mieszkania lub domy, parking), co to ogranicza, zagrożenia od najpoważniejszego i lista rzeczy do sprawdzenia przed podpisaniem umowy. Pisz prosto, bez żargonu.`,
          },
        },
      ],
    }),
  );

  s.registerResource(
    'Koncepcja 3D',
    WIDOK,
    { title: 'Koncepcja 3D', mimeType: MIME_WIDOKU, _meta: { ui: { prefersBorder: false } } },
    async (uri) => ({
      contents: [
        {
          uri: uri.href,
          mimeType: MIME_WIDOKU,
          text: (await zasob('widok.html')).toString('utf8'),
          _meta: { ui: { prefersBorder: false } },
        },
      ],
    }),
  );
  return s;
}
