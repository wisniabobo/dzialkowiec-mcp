import { PNG } from 'pngjs';
import { z } from 'zod';
import * as A from './analiza.js';
import { BladZrodla, sprobuj } from './data/http.js';
import { limityZTekstu, type OdczytLimitow } from './data/limity.js';
import { rysunekPlanu, type StanPlanistyczny } from './data/plany.js';
import type { LiniaZabudowy, TerenPlanu } from './data/tereny.js';
import { POZA_ZASIEGIEM, type Zagrozenie } from './data/zagrozenia.js';
import type { Ustalenia, Zabudowa } from './engine/typy.js';
import type { Punkt } from './geo/geometria.js';
import { naChlonnosc, type Parametry, ustalenia } from './parametry.js';
import { plikiRaportu, schematParametrow, znajdz } from './server.js';
import * as T from './tools/tekst.js';

/**
 * Dane dla strony internetowej. Serwer tylko czyta rejestry i uchwały; budynek układa przeglądarka tym samym
 * silnikiem, więc suwaki działają od razu, a serwer obsługuje wielu ludzi naraz.
 */
export type CzescBadania =
  | { c: 'kolejka'; przed: number }
  | { c: 'kandydaci'; opis: string; lista: { id: string; gdzie: string }[] }
  | { c: 'teren'; teren: A.Teren; opis: string; znalezione?: string }
  | {
      c: 'plan';
      sciezka: StanPlanistyczny['sciezka'];
      jest: boolean | null;
      symbol?: string;
      opis: string;
      ostrzezenie?: string;
      czas: string;
      uchwaly: A.ZrodloUchwaly[];
      /** Rysunek planu z obrysem działki (PNG w adresie `data:`). */
      rysunek?: string;
      /** Limity ze strefy planu ogólnego, gdy nie ma planu miejscowego. */
      ogolny?: { ustalenia: Ustalenia; opis: string };
      /** Tereny na działce i linie zabudowy, gdy gmina udostępnia rysunek planu w wektorach. */
      tereny?: TerenPlanu[];
      linie?: LiniaZabudowy[];
      proponowana: Zabudowa;
    }
  | ({ c: 'limity' } & LimityDlaStrony)
  | { c: 'zagrozenia'; lista: Zagrozenie[]; pozaZasiegiem: string[] }
  | { c: 'blad'; blad: string }
  | { c: 'koniec' };

export type LimityDlaStrony =
  | {
      stan: 'jest';
      symbol: string;
      url: string;
      tytul: string;
      /** Późniejsze zmiany planu, które mogły dotknąć tego terenu. */
      nowsze: { tytul: string; url: string; od?: string }[];
      /** Odczyt dla każdego rodzaju zabudowy: ten sam paragraf ma czasem osobne limity dla domów i dla usług. */
      odczyty: Partial<Record<Zabudowa, OdczytLimitow>>;
      tresc: string;
      /** Teren, na którym plan zwykle nie pozwala budować: droga, zieleń, wody. */
      ostrzezenie?: string;
    }
  | {
      stan: 'brak';
      powod: 'symbol' | 'link' | 'teren' | 'projekt' | 'skan' | 'blad';
      opis: string;
      symbol?: string;
      url?: string;
      symbole?: string[];
      tresc?: string;
      ostrzezenie?: string;
    };

const ZABUDOWY: Zabudowa[] = [
  'wielorodzinna',
  'szeregowa',
  'blizniacza',
  'jednorodzinna',
  'biurowa',
  'handlowa',
  'magazynowa',
];

const cm = (v: number) => Math.round(v * 100) / 100;
const pkt = (p: Punkt): Punkt => ({ x: cm(p.x), y: cm(p.y) });
const pierscienie = (o: Punkt[][]) => o.map((r) => r.map(pkt));

/** Teren bez tego, czego przeglądarka nie potrzebuje, z dokładnością do centymetra. */
function odchudz(t: A.Teren): A.Teren {
  const dz = (d: A.Teren['dzialka']) => ({
    ...d,
    obrys: pierscienie(d.obrys),
    boki: d.boki.map((b) => ({ ...b, punkty: b.punkty.map(pkt), dlugosc: cm(b.dlugosc) })),
  });
  return {
    ...t,
    ewid: t.ewid.map((e) => ({ ...e, obrysy: pierscienie(e.obrysy) })),
    dzialka: dz(t.dzialka),
    czesci: t.czesci.map(dz),
    osm: t.osm && {
      budynki: t.osm.budynki.map((b) => ({ ...b, rzut: pierscienie(b.rzut), wysokosc: cm(b.wysokosc) })),
      drogi: t.osm.drogi.map((d) => ({ ...d, linia: d.linia.map(pkt) })),
      naDzialce: t.osm.naDzialce.map((b) => ({ ...b, rzut: pierscienie(b.rzut), wysokosc: cm(b.wysokosc) })),
      linie: [],
      obszary: [],
      uslugi: [],
      terenZabudowy: t.osm.terenZabudowy,
      blisko: t.osm.blisko,
      daleko: t.osm.daleko,
    },
  };
}

/** Od czego zacząć, gdy symbol nic nie mówi: strefa planu ogólnego, a na końcu wielkość działki. */
function proponowana(t: A.Teren, p: StanPlanistyczny): Zabudowa {
  const zSymbolu = A.zabudowaZSymbolu(p.mpzp.symbol);
  if (zSymbolu) return zSymbolu;
  const strefa = (p.pog ?? p.pogProjekt)?.strefy[0]?.symbol ?? '';
  const zeStrefy: Record<string, Zabudowa> = {
    SW: 'wielorodzinna',
    SJ: 'jednorodzinna',
    SZ: 'jednorodzinna',
    SU: 'biurowa',
    SH: 'handlowa',
    SP: 'magazynowa',
  };
  return zeStrefy[strefa] ?? (t.dzialka.powierzchnia < 1800 ? 'jednorodzinna' : 'wielorodzinna');
}

async function czytajLimity(symbol: string | undefined, uchwaly: A.ZrodloUchwaly[]): Promise<LimityDlaStrony> {
  const l = await odczytaj(symbol, uchwaly);
  return { ...l, ostrzezenie: T.ostrzezenieTerenu(symbol) || undefined };
}

async function odczytaj(symbol: string | undefined, uchwaly: A.ZrodloUchwaly[]): Promise<LimityDlaStrony> {
  if (!symbol)
    return {
      stan: 'brak',
      powod: 'symbol',
      opis: 'Urząd nie podaje symbolu terenu. Odczytaj go z rysunku planu: to litery z cyfrą w czerwonym obrysie, np. 12MN albo MW.3.',
    };
  if (!uchwaly.length)
    return {
      stan: 'brak',
      powod: 'link',
      symbol,
      opis: 'Rejestr nie podaje adresu uchwały. Znajdź ją w BIP gminy albo w dzienniku urzędowym województwa i wklej link, albo wpisz limity ręcznie.',
    };
  const { trafione, najblizsze: n, bledy } = await A.zapisyTerenu(uchwaly, symbol);
  if (trafione)
    return {
      stan: 'jest',
      symbol,
      url: trafione.zrodlo.url,
      tytul: trafione.zrodlo.tytul,
      odczyty: Object.fromEntries(ZABUDOWY.map((x) => [x, limityZTekstu(trafione.zapisy.w, x, symbol)])),
      tresc: trafione.zapisy.w.tresc,
      nowsze: trafione.nowsze.map(({ tytul, url, od }) => ({ tytul, url, od })),
    };
  const brak = (
    powod: Extract<LimityDlaStrony, { stan: 'brak' }>['powod'],
    opis: string,
    reszta = {},
  ): LimityDlaStrony => ({
    stan: 'brak',
    powod,
    symbol,
    url: n?.u.url ?? bledy[0]?.url,
    opis,
    ...reszta,
  });
  // Obowiązujący tekst mógł być właśnie w pliku, którego nie udało się pobrać: to trzeba powiedzieć wprost.
  const zly = n?.pominiete[0];
  if (zly && !n?.skan)
    return brak(
      'blad',
      `Nie udało się pobrać uchwały (${zly.powod.replace(/^Uchwała: /, '')}). Otwórz ją i przepisz limity ręcznie.`,
      {
        url: zly.url,
      },
    );
  if (n?.u.projekt)
    return brak(
      'projekt',
      'Pod tym adresem jest tylko projekt uchwały, a on nie obowiązuje. Znajdź uchwalony tekst i wklej link.',
    );
  if (n?.skan)
    return brak(
      'skan',
      'Uchwała to skan, którego program nie czyta. Otwórz ją, znajdź paragraf o swoim terenie i przepisz limity ręcznie.',
      { url: n.skan.url },
    );
  if (n?.u.uszkodzony)
    return brak(
      'skan',
      'Tekst tej uchwały powstał ze skanu i ma przekręcone znaki, więc program nie bierze z niego liczb. Otwórz ją i przepisz limity ręcznie.',
      { symbole: n.w.symbole, tresc: n.w.tresc },
    );
  if (n)
    return brak(
      'teren',
      `W uchwale nie ma paragrafu o terenie ${symbol}. Sprawdź symbol na rysunku albo wpisz limity ręcznie.`,
      {
        symbole: n.w.symbole,
        tresc: n.w.tresc,
      },
    );
  return brak(
    'blad',
    `${bledy[0]?.blad ?? 'Nie udało się pobrać uchwały'}. Otwórz ją w nowej karcie i przepisz limity ręcznie.`,
  );
}

export async function badajDzialke(q: string, wyslij: (c: CzescBadania) => void): Promise<void> {
  const traf = await A.odszukaj(q);
  if ('kandydaci' in traf) {
    wyslij({
      c: 'kandydaci',
      opis: traf.opis,
      lista: traf.kandydaci.map((k) => ({ id: k.id, gdzie: `${k.gmina}, obręb ${k.obreb}, pow. ${k.powiat}` })),
    });
    return;
  }
  const t = await A.wczytaj(traf.wybor);
  wyslij({ c: 'teren', teren: odchudz(t), opis: T.opisDzialki(t), znalezione: traf.opis });
  const czytaj = A.plan(t);
  const plan = async () => {
    const p = await czytaj;
    const [uchwaly, rys] = await Promise.all([A.uchwaly(p), p.mpzp.rysunek ? sprobuj(rysunekPlanu(t.dzialka)) : null]);
    wyslij({
      c: 'plan',
      sciezka: p.sciezka,
      jest: p.mpzp.jest,
      symbol: p.mpzp.symbol,
      opis: T.opisPlanu(p),
      ostrzezenie: T.ostrzezenieTerenu(p.mpzp.symbol) || undefined,
      czas: T.opisCzasuPozwolenia(t.ewid[0]?.id),
      uchwaly,
      rysunek:
        rys?.ok && rys.dane ? `data:image/png;base64,${PNG.sync.write(rys.dane.png).toString('base64')}` : undefined,
      ogolny: p.mpzp.jest === false ? (A.limityZPlanuOgolnego(p) ?? undefined) : undefined,
      tereny: p.mpzp.tereny?.map((x) => ({ ...x, obrys: pierscienie(x.obrys) })),
      linie: p.mpzp.linie?.map((l) => ({ ...l, punkty: l.punkty.map(pkt) })),
      proponowana: proponowana(t, p),
    });
    if (p.mpzp.jest !== false && (p.mpzp.jest || p.mpzp.rysunek)) {
      const l = await czytajLimity(p.mpzp.symbol, uchwaly);
      // Bez rysunku na stronie nie ma skąd odczytać symbolu, więc mówimy, gdzie go szukać.
      if (l.stan === 'brak' && l.powod === 'symbol' && !(rys?.ok && rys.dane))
        l.opis =
          'Urząd nie podaje symbolu terenu ani rysunku, który dałoby się tu pokazać. Znajdź działkę w serwisie mapowym gminy albo poproś w urzędzie o wypis i wyrys z planu, a potem wpisz symbol.';
      wyslij({ c: 'limity', ...l });
    }
  };
  await Promise.all([
    plan(),
    A.zagrozenia(t, czytaj).then((lista) => wyslij({ c: 'zagrozenia', lista, pozaZasiegiem: POZA_ZASIEGIEM })),
  ]);
}

const ZapytanieLimity = z.object({
  dzialka: z.string().min(3).max(4000),
  symbol: z.string().min(1).max(24),
  url: z.string().url().max(600).optional(),
});

/** Limity dla symbolu, który użytkownik odczytał z rysunku, i ewentualnie dla linku, który sam znalazł. */
export async function limityDlaSymbolu(dane: unknown): Promise<LimityDlaStrony> {
  const p = ZapytanieLimity.parse(dane);
  if (p.url) return czytajLimity(p.symbol, [{ tytul: 'Podany adres', url: p.url }]);
  return czytajLimity(p.symbol, await A.uchwaly(await A.plan(await znajdz(p.dzialka))));
}

export const PLIKI = [
  'raport.pdf',
  'model-3d.html',
  'koncepcja.dxf',
  'koncepcja.ifc',
  'koncepcja.glb',
  'koncepcja.geojson',
  'zestawienie.csv',
] as const;
const ZapytaniePlik = z.object({
  dzialka: z.string().min(3).max(4000),
  parametry: schematParametrow,
  plik: z.enum(PLIKI),
  uchwala: z.object({ symbol: z.string().max(24), url: z.string().url().max(600) }).optional(),
  /** Zasady z uchwały, których nie ma w parametrach rozmowy. */
  dodatkowe: z
    .object({
      minIntensywnosc: z.number().min(0).max(20),
      minWysokosc: z.number().min(0).max(250),
      minKondygnacje: z.number().min(0).max(60),
      wysokoscStromy: z.number().min(0).max(250),
    })
    .partial()
    .optional(),
  ai: z.boolean().default(false),
});

/** Jeden plik z raportu, policzony na serwerze przy dokładnie tych limitach, które widać na ekranie. */
export async function plikDlaStrony(dane: unknown): Promise<{ nazwa: string; dane: Buffer; mime: string }> {
  const p = ZapytaniePlik.parse(dane);
  const t = await znajdz(p.dzialka);
  const zrodlo = p.uchwala && `uchwała, teren ${p.uchwala.symbol}: ${p.uchwala.url}`;
  const parametry = p.parametry as Parametry;
  const plan = await sprobuj(A.plan(t));
  const strefa = plan.ok ? A.strefaPlanu(plan.dane.mpzp, p.uchwala?.symbol ?? parametry.symbol) : undefined;
  const u = { ...ustalenia(parametry), ...p.dodatkowe, ...(strefa ? { strefa } : {}) };
  const a = A.policz(t, naChlonnosc(parametry, u), zrodlo);
  const [plik] = await plikiRaportu(a, { stopkaAi: p.ai, tylko: [p.plik] });
  if (!plik)
    throw new BladZrodla('Plik', 'przy tych limitach nie mieści się żaden budynek, więc nie ma czego zapisać', 409);
  return plik;
}
