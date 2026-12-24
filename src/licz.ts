import { BladZrodla } from './data/blad.js';
import type { Ewidencja } from './data/egib.js';
import type { OdczytanaZasada, OdczytanyLimit, OdczytLimitow } from './data/limity.js';
import type { OtoczenieOsm } from './data/osm.js';
import type { PlanMiejscowy, StanPlanistyczny } from './data/plany.js';
import type { Sasiad } from './data/sasiedztwo.js';
import { drogaWPlanie, tenSamSymbol } from './data/symbole.js';
import type { DzialkaEwid } from './data/uldk.js';
import { skrocDzialki } from './data/wybor.js';
import { policzChlonnosc, type ZapytanieChlonnosci } from './engine/chlonnosc.js';
import { RODZAJE } from './engine/rodzaje.js';
import type { StrefaPlanu } from './engine/strefa.js';
import type { Chlonnosc, Ustalenia, Zabudowa, Zalozenia } from './engine/typy.js';
import { mieszkaniaWPowiecie } from './engine/wzorce.js';
import { type Dzialka, type Ksztalt, ksztalt, zPuwg } from './geo/dzialka.js';
import { pole, przeciecie, punktWewnetrzny, suma, wewnatrz } from './geo/geometria.js';
import { przepis } from './law/zrodla.js';

/**
 * Obliczenia na danych, które ktoś już pobrał. Bez sieci, dysku i modułów Node, więc ten sam kod liczy
 * w rozmowie, w raporcie i w przeglądarce na stronie.
 */

export interface Teren {
  ewid: DzialkaEwid[];
  /** Zwięzły zapis wszystkich działek, np. „141201_1.0001.6509-6518”. Można go podać w kolejnym zapytaniu. */
  nazwa: string;
  dzialka: Dzialka;
  /** Części, które się nie stykają (od największej). Zwykle jedna. */
  czesci: Dzialka[];
  /** Niezabudowane działki po sąsiedzku, które można by dokupić. */
  wolne: Sasiad[];
  ksztalt: Ksztalt;
  dlugosc: number;
  szerokosc: number;
  ewidencja: Ewidencja | null;
  osm: OtoczenieOsm | null;
  dzialkiDrogowe: string[];
  /** W granicach administracyjnych miasta (z kodu rodzaju gminy w identyfikatorze). */
  miasto: boolean;
  uwagi: string[];
}

export interface ParametryChlonnosci {
  zabudowa: Zabudowa;
  ustalenia: Ustalenia;
  zalozenia?: Partial<Omit<Zalozenia, 'zabudowa'>>;
  /** Boki od strony drogi wskazane ręcznie, np. ["A"]. */
  drogaOdBoku?: string[];
}

export interface Analiza {
  id: string;
  teren: Teren;
  parametry: ParametryChlonnosci;
  wynik: Chlonnosc;
  /** Skąd wzięto limity, gdy nie podał ich użytkownik. */
  zrodloLimitow?: string;
  /** Pozostałe części terenu, gdy działki się nie stykają. Ta analiza dotyczy największej. */
  pozostale: Analiza[];
}

const MAKS_POWIERZCHNIA = 80_000;
/** Skrawków mniejszych niż 100 m² nie liczymy jako osobnych terenów budowlanych. */
const MIN_CZESC = 100;
const MAKS_CZESCI = 6;

/** Krótki, powtarzalny skrót: ta sama działka i te same limity dają zawsze ten sam identyfikator. */
function skrot(tekst: string): string {
  let [a, b] = [0xdeadbeef, 0x41c6ce57];
  for (let i = 0; i < tekst.length; i++) {
    const z = tekst.charCodeAt(i);
    a = Math.imul(a ^ z, 2654435761);
    b = Math.imul(b ^ z, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  return (a >>> 0).toString(16).padStart(8, '0').slice(0, 6);
}

export function policzTeren(t: Teren, p: ParametryChlonnosci, zrodloLimitow?: string): Analiza {
  if (t.czesci.length > 1) {
    const [glowna, ...reszta] = t.czesci.filter((c, i) => i === 0 || c.powierzchnia >= MIN_CZESC).slice(0, MAKS_CZESCI);
    const pozostale = reszta.map((c) => policzTeren(czescTerenu(t, c), p, zrodloLimitow));
    return { ...policzTeren(czescTerenu(t, glowna as Dzialka), p, zrodloLimitow), pozostale };
  }
  if (t.dzialka.powierzchnia > MAKS_POWIERZCHNIA)
    throw new BladZrodla('Chłonność', 'teren ma ponad 8 ha. Podziel go na etapy i policz każdy osobno', 400);
  const wynik = policzChlonnosc(zapytanie(t, p));
  const naKilku = budynekNaKilkuDzialkach(t, wynik);
  if (naKilku) wynik.uwagi.push(naKilku);
  return { id: idAnalizy(t, p), teren: t, parametry: p, wynik, zrodloLimitow, pozostale: [] };
}

export const idAnalizy = (t: Teren, p: ParametryChlonnosci): string =>
  skrot(JSON.stringify([t.ewid.map((e) => e.id).sort(), p]));

/** Jedna z osobnych części terenu jako samodzielny teren z własnymi działkami. */
function czescTerenu(t: Teren, d: Dzialka): Teren {
  const ewid = t.ewid.filter((e) => {
    const o = e.obrysy[0];
    return o && wewnatrz(zPuwg(d, punktWewnetrzny([o])), d.obrys);
  });
  return {
    ...t,
    ewid: ewid.length ? ewid : t.ewid,
    nazwa: skrocDzialki((ewid.length ? ewid : t.ewid).map((e) => e.id)),
    dzialka: d,
    czesci: [d],
    ksztalt: ksztalt(d.obrys),
  };
}

export function zapytanie(t: Teren, p: ParametryChlonnosci): ZapytanieChlonnosci {
  const dzialka: Dzialka = {
    ...t.dzialka,
    boki: t.dzialka.boki.map((b) =>
      p.drogaOdBoku?.length
        ? {
            ...b,
            sasiedztwo: p.drogaOdBoku.includes(b.id)
              ? 'droga'
              : b.sasiedztwo === 'droga'
                ? 'niezabudowana'
                : b.sasiedztwo,
          }
        : b,
    ),
  };
  return {
    dzialka,
    zabudowa: p.zabudowa,
    ustalenia: p.ustalenia,
    zalozenia: { ...p.zalozenia, ileDzialek: t.ewid.length },
    // Gdy plan podaje linię zabudowy, to ona rozstrzyga o odsunięciu od drogi.
    otoczenie: {
      budynki: t.osm?.budynki ?? [],
      drogi: p.ustalenia.liniaZabudowy === undefined && !p.ustalenia.strefa?.linie.length ? (t.osm?.drogi ?? []) : [],
    },
    istniejace: t.osm?.naDzialce,
    szerokosc: t.szerokosc,
    dlugosc: t.dlugosc,
    rynek: mieszkaniaWPowiecie(t.ewid[0]?.id),
  };
}

/** Dom albo blok postawiony na granicy dwóch działek: wolno, ale najpierw trzeba uporządkować własność. */
function budynekNaKilkuDzialkach(t: Teren, c: Chlonnosc): string | undefined {
  if (t.ewid.length < 2) return undefined;
  for (const b of c.warianty[0]?.bryly ?? []) {
    const pod = t.ewid.filter(
      (e) =>
        pole(
          przeciecie(
            [b.rzut],
            e.obrysy.map((o) => o.map((p) => zPuwg(t.dzialka, p))),
          ),
        ) > 1,
    );
    if (pod.length > 1)
      return `Budynek stoi na ${pod.length} działkach naraz (${skrocDzialki(pod.map((e) => e.id))}). To dozwolone, gdy tworzą jedną działkę budowlaną. Jeśli mają osobne księgi wieczyste, przed wnioskiem o pozwolenie połącz je w jedną nieruchomość (${przepis('KW', 'art. 21')}), inaczej od granicy między nimi trzeba zachować odległości jak od sąsiada.`;
  }
  return undefined;
}

/** Rodzaj zabudowy, od którego warto zacząć przy danym symbolu. Bez wartości, gdy symbol o tym nie mówi. */
export function zabudowaZSymbolu(symbol = ''): Zabudowa | undefined {
  const s = symbol.replace(/[^A-Za-z/,-]/g, '').toUpperCase();
  if (/MW/.test(s)) return 'wielorodzinna';
  if (/MNS/.test(s)) return 'szeregowa';
  if (/MN|MR|RM|^M(?![UW])/.test(s)) return 'jednorodzinna';
  if (/UC|UH/.test(s)) return 'handlowa';
  if (/^U|MU/.test(s)) return /MU/.test(s) ? undefined : 'biurowa';
  return /^P/.test(s) ? 'magazynowa' : undefined;
}

/** Ile kondygnacji razem i ile z nich pełnych, gdy uchwała mówi o poddaszu. */
function zPoddaszem(
  k: number | undefined,
  p: Extract<OdczytanaZasada, { pole: 'poddasze' }> | undefined,
): { razem?: number; pelne?: number } {
  if (!p) return { razem: k };
  // „II kondygnacje, a przy dachu stromym III w poddaszu”: numer kondygnacji mówi, ile ich jest razem.
  if (p.razem && p.razem >= (k ?? 0)) return { razem: p.razem, pelne: p.razem - 1 };
  // „2 kondygnacje i poddasze”, a obok wyższy limit dla innej zabudowy: nie wiadomo, który jest nasz.
  if (p.razem && p.wartosc === 'dodatkowe') return { razem: k };
  // „Parter z poddaszem” bez liczby kondygnacji to jedna pełna i poddasze.
  if (p.wartosc === 'dodatkowe') return { razem: (k ?? 1) + 1, pelne: k ?? 1 };
  return k !== undefined && k > 1 ? { razem: k, pelne: k - 1 } : { razem: k };
}

/** Odczyt uchwały w postaci, której potrzebuje silnik. Limit w metrach kwadratowych przeliczamy na udział działki. */
export function ustaleniaZLimitow(
  { limity, zasady }: Pick<OdczytLimitow, 'limity' | 'zasady'>,
  z: Zabudowa,
  powierzchnia: number,
): Ustalenia {
  const v = Object.fromEntries(limity.map((x) => [x.pole, x.wartosc])) as Partial<
    Record<OdczytanyLimit['pole'], number>
  >;
  const zasada = <P extends OdczytanaZasada['pole']>(pole: P) =>
    zasady.find((x): x is Extract<OdczytanaZasada, { pole: P }> => x.pole === pole);
  const metry = (
    pole: 'okap' | 'kalenica' | 'front' | 'elewacja' | 'minIntensywnosc' | 'minWysokosc' | 'minKondygnacje',
  ) => zasady.find((x) => x.pole === pole)?.wartosc as number | undefined;
  const jest = (pole: OdczytanaZasada['pole']) => zasady.some((x) => x.pole === pole) || undefined;
  const zMetrow = v.zabudowaM2 && powierzchnia > 0 ? Math.min(1, v.zabudowaM2 / powierzchnia) : undefined;
  const zabudowa =
    zMetrow !== undefined && v.zabudowa !== undefined ? Math.min(zMetrow, v.zabudowa) : (v.zabudowa ?? zMetrow);
  const dach = zasada('dach');
  const okap = metry('okap');
  const { razem, pelne } = zPoddaszem(v.kondygnacje, zasada('poddasze'));
  // Poddasze i okap wyraźnie niższy od kalenicy znaczą dach stromy, choćby uchwała go nie nazwała.
  const zNiskimOkapem = okap !== undefined && v.wysokosc !== undefined && v.wysokosc - okap >= 2.5;
  const u: Ustalenia = {
    intensywnosc: v.intensywnosc,
    zabudowa,
    zielen: v.zielen,
    wysokosc: v.wysokosc,
    kondygnacje: razem,
    pelneKondygnacje: pelne,
    minDzialka: v.minDzialka,
    dach: dach?.wartosc ?? (pelne !== undefined || zNiskimOkapem ? 'stromy' : undefined),
    katDachu: dach?.kat,
    okap,
    wysokoscStromy: metry('kalenica'),
    jedenDom: jest('jedenDom'),
    minFront: metry('front'),
    maksElewacja: metry('elewacja'),
    bezPodziemia: jest('bezPodziemia'),
    minIntensywnosc: metry('minIntensywnosc'),
    minWysokosc: metry('minWysokosc'),
    minKondygnacje: metry('minKondygnacje'),
    ...(RODZAJE[z].mieszkalny ? { miejscNaMieszkanie: v.parking } : { miejscNa100m2: v.parking }),
  };
  return Object.fromEntries(Object.entries(u).filter(([, x]) => x !== undefined));
}

/**
 * Granice, ulice i linie zabudowy dla wybranego terenu. Bez wartości, gdy gmina nie udostępnia rysunku w wektorach
 * albo podany symbol nie leży na działce.
 */
export function strefaPlanu(
  p: Pick<PlanMiejscowy, 'symbol' | 'tereny' | 'linie'>,
  symbol: string | undefined = p.symbol,
): StrefaPlanu | undefined {
  const naDzialce = (p.tereny ?? []).filter((t) => t.udzial > 0.001);
  const wybrane = naDzialce.filter((t) => tenSamSymbol(t.symbol, symbol));
  if (!wybrane.length) return undefined;
  return {
    symbol: (wybrane[0] as (typeof wybrane)[number]).symbol,
    obrys: suma(wybrane.flatMap((t) => t.obrys)),
    udzial: Math.min(
      1,
      wybrane.reduce((s, t) => s + t.udzial, 0),
    ),
    reszta: naDzialce.filter((t) => !wybrane.includes(t)).map(({ symbol, udzial }) => ({ symbol, udzial })),
    drogi: (p.tereny ?? [])
      .filter((t) => drogaWPlanie(t.symbol) && !wybrane.includes(t))
      .map(({ symbol, obrys }) => ({ symbol, obrys })),
    linie: p.linie ?? [],
  };
}

/** Limity ze strefy planu ogólnego: przydatne, gdy nie ma planu miejscowego ani decyzji WZ. */
export function limityZPlanuOgolnego(p: StanPlanistyczny): { ustalenia: Ustalenia; opis: string } | null {
  const zrodlo = p.pog ?? p.pogProjekt;
  const s = zrodlo?.strefy[0];
  if (!s || (s.intensywnosc === undefined && s.wysokosc === undefined && s.zabudowa === undefined)) return null;
  return {
    ustalenia: {
      intensywnosc: s.intensywnosc,
      wysokosc: s.wysokosc,
      zabudowa: s.zabudowa,
      zielen: s.zielen,
      srodmiejska: zrodlo?.srodmiejska || undefined,
    },
    opis: `${p.pog ? 'plan ogólny' : 'projekt planu ogólnego'}, strefa ${s.oznaczenie}`,
  };
}
