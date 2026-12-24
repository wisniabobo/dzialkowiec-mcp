import { type Dzialka, ksztalt, type Sasiedztwo } from '../geo/dzialka.js';
import {
  type Obszar,
  obrocObszar,
  odleglosc,
  odlegloscObszarow,
  odsun,
  type Pierscien,
  type Punkt,
  pole,
  prostokat,
  przeciecie,
  ramkaObszaru,
  roznica,
  suma,
  zaokr,
} from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import { przepis } from '../law/zrodla.js';
import {
  dopasuj,
  kondygnacjeZWysokosci,
  type Limity,
  liczbaDomow,
  MIN_DLUGOSC,
  MIN_PLOMBA,
  naddatek,
  odejmijDom,
  type Program,
  policzStan,
  SEGMENT,
  type Stan,
  stanRzutow,
  wysokoscBudynku,
  zielenNaDachu,
} from './bilans.js';
import { kalenica, najwyzejZDachem, przekroj, type WymogiDachu, zakresKata } from './dach.js';
import { drugiScenariusz, ocenIstniejace, ocenNadbudowe, type StanIstniejacy, trakt } from './istniejace.js';
import { DOMYSLNA_LINIA_ZABUDOWY, obszarZabudowy, odsuniecie, WASKA_ODLEGLOSC, type WarunkiObszaru } from './obszar.js';
import { cofnij } from './pietra.js';
import { pasyScian, przylega, type ScianaWGranicy, scianyWGranicy, zestawyScian } from './plomba.js';
import { MODEL, uzytkowa } from './pum.js';
import { czyDomy, czyUzytkowa, RODZAJE } from './rodzaje.js';
import { OKNO_PARTERU, type PozycjaSlonca, sloncePodczasRownonocy, zbadajSlonce, zbieznoscPuwg } from './slonce.js';
import { czescWTerenie, przedLinia } from './strefa.js';
import { zaplanujTeren } from './teren.js';
import type {
  Bryla,
  BudynekIstniejacy,
  BudynekSasiada,
  Chlonnosc,
  Chwyt,
  Dzwignia,
  Kontrola,
  Ograniczenie,
  Otoczenie,
  Parametr,
  Parkowanie,
  Pochodzenie,
  Ustalenia,
  Wariant,
  Zabudowa,
  Zalozenia,
} from './typy.js';
import { kierunki, paski, poleUkladu, rzutPlacu, rzutSkrzydla, type Skrzydlo, skroc, ukladyObrzezne } from './uklad.js';
import { type Rynek, WZORCE } from './wzorce.js';

export interface ZapytanieChlonnosci {
  dzialka: Dzialka;
  zabudowa: Zabudowa;
  ustalenia: Ustalenia;
  zalozenia?: Partial<Omit<Zalozenia, 'zabudowa'>>;
  otoczenie: Otoczenie;
  /** Położenie geograficzne działki [°], potrzebne do obliczeń słońca. */
  szerokosc: number;
  dlugosc: number;
  /** Jakie mieszkania naprawdę buduje się w okolicy (Rejestr Cen Nieruchomości). */
  rynek?: Rynek;
  /** Budynki, które już stoją na działce. */
  istniejace?: BudynekIstniejacy[];
}

/** Zapytanie po uwzględnieniu rysunku planu i tego, co już stoi. */
interface Zapytanie extends ZapytanieChlonnosci {
  /** Pas przed liniami zabudowy z rysunku planu. */
  przedLinia?: Obszar;
  stan?: StanIstniejacy;
  /** Obrysy budynków, które zostają. */
  stoja?: Obszar;
  /** Ściany sąsiadów stojące dokładnie w granicy działki. */
  sciany?: ScianaWGranicy[];
  uwagi?: string[];
  /** Szereg na płytkiej działce: próbujemy też domów o mniejszej głębokości. */
  waskiSzereg?: boolean;
}

/**
 * Zanim cokolwiek ustawimy: działkę zawężamy do terenu planu, z linii zabudowy robimy pas bez budynków, a to, co ma
 * zostać, traktujemy jak budynek sąsiada, od którego trzeba zachować odległości.
 */
function przygotuj(z: ZapytanieChlonnosci): Zapytanie {
  const s = z.ustalenia.strefa;
  const uwagi: string[] = [];
  const dzialka = s ? czescWTerenie(z.dzialka, s) : z.dzialka;
  if (s && dzialka.powierzchnia < 0.985 * z.dzialka.powierzchnia) {
    const reszta = s.reszta.filter((r) => r.udzial > 0.01).map((r) => `${r.symbol} ${proc(r.udzial)}`);
    uwagi.push(
      `W terenie ${s.symbol} leży ${pl(dzialka.powierzchnia)} z ${pl(z.dzialka.powierzchnia)} m² działki${reszta.length ? ` (reszta: ${reszta.join(', ')})` : ''}. Wskaźniki i budynki policzono tylko dla tej części.`,
    );
  }
  const linie = s?.linie.length ? przedLinia(dzialka, s) : undefined;
  if (linie?.niepewne)
    uwagi.push('Części linii zabudowy z rysunku planu program nie umiał przypisać do ulicy. Sprawdź je na rysunku.');
  const stan = ocenIstniejace(z.istniejace, dzialka, z.zalozenia?.istniejace) ?? undefined;
  const zostaja = (z.istniejace ?? []).filter((b) => stan?.budynki.some((q) => q.zostaje && q.rzut === b.rzut));
  const sciany = scianyWGranicy(dzialka, z.otoczenie.budynki);
  // Budynek stojący głównie u sąsiada jest już na liście sąsiadów, więc tu dokładamy tylko te z działki.
  const nowiSasiedzi = zostaja.filter((b) => b.naTerenie > 0.5 * b.powierzchnia);
  return {
    ...z,
    dzialka,
    przedLinia: linie?.obszar.length ? linie.obszar : undefined,
    stan,
    stoja: zostaja.length ? zostaja.flatMap((b) => b.rzut) : undefined,
    sciany: sciany.length ? sciany : undefined,
    otoczenie: nowiSasiedzi.length
      ? { ...z.otoczenie, budynki: [...z.otoczenie.budynki, ...nowiSasiedzi] }
      : z.otoczenie,
    uwagi,
  };
}

const pl = (v: number, m = 0) => v.toLocaleString('pl-PL', { minimumFractionDigits: 0, maximumFractionDigits: m });
const proc = (v: number) => `${pl(v * 100, 1)}%`;

/**
 * Sprawdza cudzy projekt: te same reguły i ten sam model powierzchni, ale budynki zostają tam,
 * gdzie narysował je architekt.
 */
export function ocenProjekt(zapytanie: ZapytanieChlonnosci, budynki: Pierscien[], kondygnacje: number): Chlonnosc {
  // Projekt pokazuje stan docelowy, więc zakładamy, że to, co stoi teraz, architekt już wziął pod uwagę.
  const z = przygotuj({ ...zapytanie, istniejace: undefined });
  const { limity, program, parametry, uwagi } = rozstrzygnij(z);
  const zbieznosc = zbieznoscPuwg(z.dlugosc, z.szerokosc);
  const x: Kontekst = {
    z,
    limity,
    program,
    slonce: sloncePodczasRownonocy(z.szerokosc, zbieznosc),
    sloncePlacu: sloncePodczasRownonocy(z.szerokosc, zbieznosc, 4, 15),
  };
  const kat = kierunki(budynki, 1)[0] ?? 0;
  const najwiekszy = budynki.reduce((a, b) => (pole([b]) > pole([a]) ? b : a));
  const skrzydlo: Skrzydlo = {
    x: 0,
    y: 0,
    kat,
    dlugosc: pole([najwiekszy]) / trakt([najwiekszy]),
    glebokosc: trakt([najwiekszy]),
    grupa: 0,
    kotwica: 0,
  };
  const wybor = z.zalozenia?.parkowanie;
  const oba: Parkowanie[] = RODZAJE[z.zabudowa].garaz && wybor !== 'naziemne' ? ['podziemne'] : ['naziemne'];
  const warianty = oba.map((parkowanie, i) => {
    const stan = stanRzutow(
      budynki.map((b) => [b]),
      [skrzydlo],
      kondygnacje,
      limity,
      program,
      parkowanie,
    );
    const k: Kandydat = {
      uklad: [skrzydlo],
      ostrozny: false,
      stan,
      ogranicza: null,
      parkowanie,
      dzialka: RODZAJE[z.zabudowa].ciagly ? limity.powierzchniaDzialki : 0,
    };
    const { ocena: _, bezStrat: __, ...w } = dopracuj(k, x, 'Projekt z rysunku', false, true);
    return { ...w, id: `P${i + 1}` };
  });
  const warunki = warunkiObszaru(z, kondygnacje);
  return {
    dzialka: z.dzialka,
    zabudowa: z.zabudowa,
    parametry,
    obszarZabudowy: obszarZabudowy(z.dzialka, warunki, z.otoczenie),
    odsuniecia: z.dzialka.boki.map((b) => ({ bok: b.id, ...odsuniecie(b, warunki) })),
    warianty,
    dzwignie: [],
    uwagi,
  };
}

/** Szerokość budynku, od której zaczynamy szukać liczby kondygnacji pod dachem stromym [m]. */
const ROZPIETOSC = (z: Zabudowa) => (RODZAJE[z].ciagly ? 11 : 8);

/** Wymagania planu dla dachu stromego; hala i sklep są na niego za szerokie. */
function wymogiDachu(z: Zapytanie): WymogiDachu | undefined {
  const u = z.ustalenia;
  if (u.dach !== 'stromy' || z.zabudowa === 'magazynowa' || z.zabudowa === 'handlowa') return undefined;
  return {
    kat: zakresKata(u.katDachu),
    okap: u.okap ?? Infinity,
    kalenica: u.wysokosc ?? Infinity,
    pelne: u.pelneKondygnacje ?? Infinity,
  };
}

/** Rozstrzyga, skąd bierze się każda liczba: z planu, z przepisu czy z założenia. */
function rozstrzygnij(z: Zapytanie) {
  const u = z.ustalenia;
  const rodzaj = RODZAJE[z.zabudowa];
  const h = z.zalozenia?.wysokoscKondygnacji ?? rodzaj.wysokoscKondygnacji;
  const wielorodzinna = z.zabudowa === 'wielorodzinna';
  const parametry: Parametr[] = [];
  const uwagi: string[] = [...(z.uwagi ?? [])];
  const dodaj = (nazwa: string, wartosc: number, tekst: string, pochodzenie: Pochodzenie) => {
    parametry.push({ nazwa, wartosc, tekst, pochodzenie });
    return wartosc;
  };

  const intensywnosc =
    u.intensywnosc !== undefined
      ? dodaj('Intensywność nadziemna', u.intensywnosc, `maks. ${pl(u.intensywnosc, 2)}`, 'plan')
      : Infinity;
  const zabudowa =
    u.zabudowa !== undefined
      ? dodaj('Powierzchnia zabudowy', u.zabudowa, `maks. ${proc(u.zabudowa)}`, 'plan')
      : Infinity;
  const brak = [
    u.intensywnosc === undefined && 'intensywności',
    u.zabudowa === undefined && 'powierzchni zabudowy',
  ].filter(Boolean);
  if (brak.length)
    uwagi.push(`Nie podano limitu ${brak.join(' ani ')}. Wynik pokazuje górną granicę z samej geometrii i przepisów.`);

  const zielen =
    u.zielen !== undefined
      ? dodaj('Powierzchnia biologicznie czynna', u.zielen, `min. ${proc(u.zielen)}`, 'plan')
      : wielorodzinna
        ? dodaj(
            'Powierzchnia biologicznie czynna',
            WT.minimalnaZielen(!!u.srodmiejska),
            `min. ${proc(WT.minimalnaZielen(!!u.srodmiejska))} (${WT.PODSTAWY.zielen})`,
            'przepis',
          )
        : dodaj('Powierzchnia biologicznie czynna', rodzaj.zielen, `min. ${proc(rodzaj.zielen)}`, 'założenie');

  const wysokosci = { wysokoscKondygnacji: h, maks: false };
  const dach = wymogiDachu(z);
  const { cokol } = naddatek(false);
  let kondygnacje: number;
  let wysokosc: number;
  if (u.wysokosc !== undefined || u.kondygnacje !== undefined) {
    // Kondygnacja dopuszczona tylko w poddaszu nie powstanie pod dachem płaskim.
    const pelne = dach ? Infinity : (u.pelneKondygnacje ?? Infinity);
    const zPlanu = Math.min(u.kondygnacje ?? Infinity, pelne, rodzaj.maksKondygnacji);
    kondygnacje = dach
      ? najwyzejZDachem(zPlanu, ROZPIETOSC(z.zabudowa), dach, h, cokol)
      : Math.min(u.wysokosc !== undefined ? kondygnacjeZWysokosci(u.wysokosc, wysokosci) : Infinity, zPlanu);
    wysokosc = dach ? dach.kalenica : (u.wysokosc ?? wysokoscBudynku(kondygnacje, wysokosci));
    if (u.wysokosc !== undefined) dodaj('Wysokość zabudowy', u.wysokosc, `maks. ${pl(u.wysokosc, 1)} m`, 'plan');
    if (u.kondygnacje !== undefined)
      dodaj(
        'Kondygnacje',
        u.kondygnacje,
        `maks. ${u.kondygnacje}${u.pelneKondygnacje !== undefined && u.pelneKondygnacje < u.kondygnacje ? ', ostatnia w poddaszu' : ''}`,
        'plan',
      );
  } else {
    kondygnacje = rodzaj.kondygnacje;
    wysokosc = dach ? Infinity : wysokoscBudynku(kondygnacje, wysokosci);
    dodaj('Kondygnacje', kondygnacje, `${kondygnacje}`, 'założenie');
    uwagi.push(
      kondygnacje === 1
        ? `Nie podano wysokości. Przyjęto jedną kondygnację o wysokości ${pl(h, 1)} m.`
        : `Nie podano wysokości. Przyjęto ${kondygnacje} kondygnacje.`,
    );
  }
  if (dach) {
    const [a, b] = dach.kat;
    const okap = dach.okap < Infinity ? `, okap do ${pl(dach.okap, 1)} m` : '';
    dodaj('Dach', b, `stromy, ${a === b ? pl(a) : `${pl(a)}–${pl(b)}`}°${okap}`, 'plan');
    if (!u.katDachu)
      uwagi.push(`Plan nakazuje dach stromy, ale nie podano kąta. Przyjęto ${pl(a)}–${pl(b)}°; sprawdź go w uchwale.`);
  } else if (u.dach) dodaj('Dach', 0, u.dach === 'plaski' ? 'płaski' : 'płaski (plan dopuszcza też stromy)', 'plan');
  if (u.dach === 'stromy' && !dach)
    uwagi.push(
      'Plan nakazuje dach stromy, a tak szeroki budynek narysowano z płaskim. Kształt dachu ustal z architektem.',
    );

  let miejscNaMieszkanie = 0;
  let miejscNa100m2 = 0;
  let miejscNa100m2Uslug = u.miejscNa100m2Uslug ?? 3;
  if (!rodzaj.mieszkalny) {
    const podane = u.miejscNa100m2 ?? u.miejscNa100m2Uslug;
    miejscNa100m2Uslug = dodaj(
      'Miejsca postojowe',
      podane ?? rodzaj.miejsc,
      `${pl(podane ?? rodzaj.miejsc, 2)} na 100 m² powierzchni użytkowej`,
      podane === undefined ? 'założenie' : 'plan',
    );
    if (podane === undefined)
      uwagi.push(`Nie podano wskaźnika parkingowego. Przyjęto ${pl(rodzaj.miejsc, 2)} miejsca na 100 m².`);
  } else if (u.miejscNa100m2 !== undefined)
    miejscNa100m2 = dodaj('Miejsca postojowe', u.miejscNa100m2, `${pl(u.miejscNa100m2, 2)} na 100 m² PUM`, 'plan');
  else if (u.miejscNaMieszkanie !== undefined)
    miejscNaMieszkanie = dodaj(
      'Miejsca postojowe',
      u.miejscNaMieszkanie,
      `${pl(u.miejscNaMieszkanie, 2)} na mieszkanie`,
      'plan',
    );
  else {
    miejscNaMieszkanie = dodaj(
      'Miejsca postojowe',
      wielorodzinna ? 1.5 : 2,
      `${wielorodzinna ? '1,5 na mieszkanie' : '2 na dom'}`,
      'założenie',
    );
    uwagi.push(
      `Nie podano wskaźnika parkingowego. Przyjęto ${wielorodzinna ? '1,5 miejsca na mieszkanie' : '2 miejsca na dom'}.`,
    );
  }

  const podane = z.zalozenia?.srednieMieszkanie;
  const srednieMieszkanie = podane ?? Math.round(z.rynek?.srednie ?? 55);
  if (z.zabudowa === 'jednorodzinna') {
    const m2 = podane ?? typowyDom(z);
    const skad = podane === undefined ? ` (${z.rynek?.opisDomu ?? 'mediana nowych domów w Polsce'})` : '';
    dodaj('Powierzchnia domu', m2, `ok. ${pl(m2)} m²${skad}`, podane === undefined ? 'dane' : 'założenie');
  }
  if (wielorodzinna)
    dodaj(
      'Średnie mieszkanie',
      srednieMieszkanie,
      `${pl(srednieMieszkanie)} m²${podane === undefined && z.rynek ? ` (${z.rynek.opis})` : ''}`,
      podane === undefined && z.rynek ? 'dane' : 'założenie',
    );

  const limity: Limity = {
    powierzchniaDzialki: z.dzialka.powierzchnia,
    intensywnosc,
    zabudowa,
    zielen,
    wysokosc,
    kondygnacje,
    miejscNaMieszkanie,
    miejscNa100m2,
    miejscNa100m2Uslug,
    minDzialka: u.minDzialka ?? 0,
    maksDomow: z.zalozenia?.ileDomow ?? Infinity,
    stoi: z.stan?.zostaje,
  };
  const program: Program = {
    zabudowa: z.zabudowa,
    srednieMieszkanie,
    wysokoscKondygnacji: h,
    parterUslugowy: !!z.zalozenia?.parterUslugowy,
    maks: false,
    minDlugosc: wielorodzinna && u.wGranicy?.length ? MIN_PLOMBA : MIN_DLUGOSC[z.zabudowa],
    ...(dach ? { dach } : {}),
  };
  return { limity, program, parametry, uwagi };
}

/**
 * Długość i głębokość rzutów domów [m]. Szereg podajemy w największej dopuszczanej długości (8 segmentów).
 * Dom wolnostojący ma domyślnie tyle, ile typowy nowy dom w powiecie (Rejestr Cen Nieruchomości).
 */
const RZUTY_DOMOW: Partial<Record<Zabudowa, [number, number][]>> = {
  szeregowa: [[8 * SEGMENT, 11]],
  blizniacza: [
    [15, 11],
    [18, 10],
  ],
};

/** Głębokość oszczędnego domu w szeregu i odsunięcie od ulicy, przy którym auta stoją przed domami [m]. */
const WASKI_SZEREG = 9;
const AUTA_PRZED_DOMEM = 6.5;

const typowyDom = (z: ZapytanieChlonnosci): number => z.rynek?.dom ?? (WZORCE.dom.nowe.powierzchnia[2] as number);

/** Rzut domu o zadanej powierzchni użytkowej, w proporcji 5:4 i o głębokości 7–12 m. */
function rzutDomu(powierzchnia: number, n: number): [number, number] {
  const rzut = powierzchnia / (n * 0.78);
  const glebokosc = Math.min(12, Math.max(7, Math.sqrt(rzut / 1.25)));
  return [Math.round((rzut / glebokosc) * 10) / 10, Math.round(glebokosc * 10) / 10];
}

/** O ile odsunąć szeregi od jednego boku, żeby obok nich zmieściła się droga wewnętrzna (reszta to pas przy granicy) [m]. */
const ALEJA = 3.5;
/** Od takiego terenu domy stoją w kilku rzędach i potrzebują wspólnej drogi [m²]. */
const TEREN_Z_ALEJA = 2500;

interface Uklad {
  skrzydla: Skrzydlo[];
  /** Układ domów z miejscem na drogę wewnętrzną wzdłuż jednego boku. */
  aleja?: boolean;
  /** Czy układ zachowuje odległości z § 12 od sąsiednich budynków. */
  ostrozny: boolean;
}
type Uklady = Map<number, Uklad[]>;

/** Długa oś działki, na której nie mieści się kwadrat 16 × 16 m; tylko dla domów. */
function waskaOs(z: ZapytanieChlonnosci): number | undefined {
  if (!czyDomy(z.zabudowa)) return undefined;
  const k = ksztalt(z.dzialka.obrys);
  return k.kwadrat16 ? undefined : k.kat;
}
const warunkiObszaru = (z: Zapytanie, n: number, maks = false): WarunkiObszaru => ({
  kondygnacje: n,
  wielorodzinny: z.zabudowa === 'wielorodzinna',
  liniaZabudowy: z.ustalenia.liniaZabudowy,
  przedLinia: z.przedLinia,
  przyDrodze: maks,
  waska: waskaOs(z),
  wGranicy: z.ustalenia.wGranicy,
  sciany: z.sciany,
  // Hala ponad 1000 m² trzyma 30 m od cudzych domów (§ 11 ust. 9), a od innych budynków 15 m (§ 283, PM do 4000 MJ/m²).
  ...(z.zabudowa === 'magazynowa' ? { odBudynkow: { mieszkalne: WT.HALA.odMieszkan, inne: WT.HALA.odInnych } } : {}),
});

/** Najwęższy dom na wąskiej działce [m]: pokój i schody obok siebie. Założenie. */
const MIN_FRONT = 4.5;

function rzutyDomow(z: Zapytanie, kondygnacje: number): [number, number][] {
  const cel = z.zalozenia?.srednieMieszkanie;
  // Pod skosami jest mniej miejsca, więc dom o tej samej powierzchni użytkowej potrzebuje większego rzutu.
  const dach = wymogiDachu(z);
  const p = dach && przekroj(kondygnacje, 9, dach, z.zalozenia?.wysokoscKondygnacji ?? 3, naddatek(false).cokol);
  const n = p?.poddasze ? kondygnacje - 1 + p.udzial : kondygnacje;
  if (z.zabudowa !== 'szeregowa' && waskaOs(z) !== undefined) {
    // Dom na całą dostępną szerokość, wydłużony w głąb działki.
    const szer = Math.floor((ksztalt(z.dzialka.obrys).szerokosc - 2 * WASKA_ODLEGLOSC) * 10) / 10;
    // Od strony drogi odsunięcie bywa większe niż 1,5 m, stąd kilka szerokości do wyboru.
    const fronty = [0, 0.5, 1.5, 3].map((m) => Math.min(14, szer - m)).filter((f) => f >= MIN_FRONT);
    if (fronty.length)
      return fronty.flatMap((f) =>
        (cel ? [cel / (n * 0.78) / f] : [9, 11, 13]).map((g): [number, number] => [f, Math.min(16, g)]),
      );
  }
  if (z.zabudowa === 'jednorodzinna') {
    // Gdy typowy dom się nie mieści, zostaje mniejszy; o wielkości podanej wprost nie dyskutujemy.
    const m2 = cel ?? typowyDom(z);
    return (cel ? [m2] : [m2, 0.8 * m2])
      .map((v) => rzutDomu(v, n))
      .map(([dl, g]): [number, number] => {
        const front = Math.min(dl, z.ustalenia.maksElewacja ?? Infinity);
        return [front, front < dl ? Math.min(13, Math.round(((dl * g) / front) * 10) / 10) : g];
      });
  }
  const typowe = RZUTY_DOMOW[z.zabudowa] ?? [];
  return z.waskiSzereg ? [...typowe, [8 * SEGMENT, WASKI_SZEREG]] : typowe;
}

/** Obszar węższy z jednego końca rzędów: tędy pobiegnie droga, która łączy je z ulicą. */
function zAleja(o: Obszar, kat: number, strona: number): Obszar {
  if (!strona) return o;
  const q = obrocObszar(o, -kat);
  const b = ramkaObszaru(q);
  const pas =
    strona > 0 ? prostokat(b.minX, b.minY, b.maxX - ALEJA, b.maxY) : prostokat(b.minX + ALEJA, b.minY, b.maxX, b.maxY);
  return obrocObszar(przeciecie(q, [pas]), kat);
}

/**
 * Wysokość, od której zależy odstęp między budynkami (§ 12). Przy dachu stromym do 45° liczy się okap: kalenica jest
 * wyżej najwyżej o tyle, o ile dalej stoi.
 */
const wysokoscCienia = (n: number, p: Program): number => {
  if (!p.dach) return wysokoscBudynku(n, p);
  const { cokol } = naddatek(p.maks);
  const sciany = n > p.dach.pelne ? p.dach.pelne * p.wysokoscKondygnacji + 1.4 : n * p.wysokoscKondygnacji + 0.25;
  return Math.min(p.dach.okap, cokol + sciany);
};

/** Wszystkie sensowne układy dla danej liczby kondygnacji, zanim zadziałają limity planu. */
function generujUklady(z: Zapytanie, n: number, wysokosc: number, maks = false): Uklad[] {
  const u = z.ustalenia;
  const wielorodzinny = z.zabudowa === 'wielorodzinna';
  const warunki = warunkiObszaru(z, n, maks);
  const pelny = obszarZabudowy(z.dzialka, warunki, z.otoczenie);
  const minimum = u.wGranicy?.length ? MIN_PLOMBA : RODZAJE.wielorodzinna.minDlugosc;
  const plomby = RODZAJE[z.zabudowa].ciagly && !RODZAJE[z.zabudowa].plac ? ukladyPlombowe(z, warunki) : [];
  if (pole(pelny) < (u.wGranicy?.length ? 25 : 60)) return plomby;

  const srodm = u.srodmiejska ? 0.5 : 1;
  const wymagana = Math.min(WT.PRZESLANIANIE.maksOdleglosc, wysokosc - OKNO_PARTERU) * srodm;
  // Wariant ostrożny zachowuje § 12 w obie strony: my nie zasłaniamy okien sąsiada, a jego budynek nie zasłania naszych.
  const strefySasiadow = z.otoczenie.budynki.flatMap((s) => {
    const dlaNas = Math.min(WT.PRZESLANIANIE.maksOdleglosc, s.wysokosc - OKNO_PARTERU) * srodm;
    const m = Math.max(dlaNas, s.mieszkalny ? wymagana : 0);
    return m > WT.POZAR.miedzyBudynkami ? odsun(s.rzut, m, false) : [];
  });
  const swiatloSasiadow = suma(strefySasiadow);
  const ostrozny = strefySasiadow.length ? roznica(pelny, swiatloSasiadow) : pelny;
  const obszary = strefySasiadow.length && pole(ostrozny) > 60 ? [ostrozny, pelny] : [pelny];

  const minOdstep = Math.max(WT.POZAR.miedzyBudynkami, wymagana);
  // Najciaśniej, jak pozwala § 12, oraz luźniej: przy 1,3 wysokości słońce ma elewacja południowa, przy 2,2 także boczne.
  const odstepy = wielorodzinny ? [minOdstep, 1.3 * minOdstep, 2.2 * minOdstep] : [0];
  const rodzaj = RODZAJE[z.zabudowa];
  const naPlac = rodzaj.plac ? odsun(z.dzialka.obrys, -1.5) : [];
  const katy = kierunki(z.dzialka.obrys, 3).flatMap((k) => [k, k + Math.PI / 2]);
  // Szczyty bez okien: w wariancie maksymalnym metr bliżej granicy, a gdy plan pozwala w niej stanąć, aż do niej.
  const slepeSzczyty =
    maks || u.wGranicy?.length
      ? katy.map((os) => obszarZabudowy(z.dzialka, { ...warunki, slepa: { os } }, z.otoczenie))
      : undefined;

  const wynik: Uklad[] = [...plomby];
  interface Typ {
    glebokosc: number;
    odstep: number;
    szczyt: number;
    min: number;
    max: number;
    modul: number | undefined;
    plac?: { strona: 1 | -1; glebokosc: number; obszar: Obszar };
  }
  // Gdy po odsunięciu od granic zostaje pas węższy niż zwykły budynek, próbujemy też płytszych.
  const [najplytszy = 0] = rodzaj.trakty;
  const wasko = rodzaj.waskie.length > 0 && pole(odsun(pelny, -najplytszy / 2)) < 0.2 * pole(pelny);
  const waskie = wasko ? rodzaj.waskie : [];
  const uzytkowe = (): Typ[] =>
    [...waskie, ...rodzaj.trakty].flatMap((glebokosc): Typ[] => {
      const max = Math.min(rodzaj.maksDlugosc, Math.max(rodzaj.minDlugosc, u.maksElewacja ?? Infinity));
      const t = { glebokosc, szczyt: 15, min: rodzaj.minDlugosc, max, modul: undefined };
      if (!rodzaj.plac) return [{ ...t, odstep: Math.max(minOdstep, 12) }];
      // Ciągniki siodłowe potrzebują ok. 35 m placu; małej hali do 24 m wystarcza 20 m dla mniejszych aut.
      const plac = glebokosc <= 24 ? 20 : rodzaj.plac;
      return ([1, -1] as const).map((strona) => ({
        ...t,
        odstep: plac,
        plac: { strona, glebokosc: plac, obszar: naPlac },
      }));
    });
  /** Najdłuższa elewacja z planu; budynek krótszy niż 9 m nie byłby już blokiem. */
  const maksDlugosc = Math.min(66, Math.max(9, u.maksElewacja ?? 66));
  /** Każdy dom po podziale dostaje działkę z frontem nie węższym, niż każe plan. */
  const frontDomu = (dl: number) => Math.max(8, (u.minFront ?? 0) * (z.zabudowa === 'blizniacza' ? 2 : 1) - dl);
  const typy: Typ[] = czyUzytkowa(z.zabudowa)
    ? uzytkowe()
    : wielorodzinny
      ? [
          ...[...waskie, ...(maks ? [13.5, 15, 16.5, 18] : rodzaj.trakty)].flatMap((glebokosc) =>
            odstepy.map((odstep) => ({
              glebokosc,
              odstep,
              szczyt: 8,
              min: Math.min(minimum, maksDlugosc),
              max: maksDlugosc,
              modul: undefined,
            })),
          ),
          ...(n >= 5 && maksDlugosc >= 26
            ? odstepy.slice(0, 2).map((odstep) => ({
                glebokosc: maks ? 22 : 20,
                odstep,
                szczyt: Math.max(12, odstep * 0.7),
                min: 18,
                max: maks ? 30 : 26,
                modul: undefined,
              }))
            : []),
        ]
      : rzutyDomow(z, n).map(([dl, glebokosc]) => ({
          glebokosc,
          odstep: z.zabudowa === 'szeregowa' ? 19 : 17,
          szczyt: z.zabudowa === 'szeregowa' ? 8 : frontDomu(dl),
          min: z.zabudowa === 'szeregowa' ? MIN_DLUGOSC.szeregowa : dl,
          max: dl,
          modul: z.zabudowa === 'szeregowa' ? SEGMENT : dl,
        }));
  // Na małej działce różne odstępy dają ten sam pojedynczy budynek, więc powtórki odrzucamy.
  const widziane = new Set<string>();
  const dodaj = (skrzydla: Skrzydlo[], ostrozny: boolean, aleja = false) => {
    const klucz = skrzydla
      .map((s) => [s.x, s.y, s.dlugosc].map((v) => Math.round(v * 2)).join() + Math.round(s.kat * 90) + s.glebokosc)
      .join('|');
    if (widziane.has(klucz)) return;
    widziane.add(klucz);
    wynik.push({ skrzydla, ostrozny, aleja });
    // To samo trzymane z drugiego końca: po skróceniu wolny teren zostaje po innej stronie.
    wynik.push({ skrzydla: skrzydla.map((q) => ({ ...q, kotwica: 1 as const })), ostrozny, aleja });
  };
  for (const [i, obszar] of obszary.entries()) {
    const ostrozny = strefySasiadow.length > 0 && i === 0 && obszary.length === 2;
    const strefy = slepeSzczyty?.map((o) => (ostrozny ? roznica(o, swiatloSasiadow) : o));
    for (const t of typy) {
      for (const [nr, kat] of katy.entries())
        for (const aleja of !rodzaj.ciagly && z.dzialka.powierzchnia > TEREN_Z_ALEJA ? [0, 1, -1] : [0]) {
          const strefa = zAleja(strefy?.[nr] ?? obszar, kat, aleja);
          const krok = Math.max(1.5, (t.glebokosc + t.odstep) / 10);
          const kandydaci: { s: Skrzydlo[]; p: number }[] = [];
          for (let przesuniecie = 0.01; przesuniecie < t.glebokosc + t.odstep; przesuniecie += krok) {
            const s = paski(strefa, {
              kat,
              glebokosc: t.glebokosc,
              odstep: t.odstep,
              odstepSzczytow: t.szczyt,
              minDlugosc: t.min,
              maxDlugosc: t.max,
              modul: t.modul,
              przesuniecie,
              kotwica: 0,

              plac: t.plac,
            });
            if (s.length) kandydaci.push({ s, p: s.reduce((a, q) => a + q.dlugosc * q.glebokosc, 0) });
          }
          kandydaci.sort((a, b) => b.p - a.p);
          // Domy mieszczą się zwykle w wielu miejscach tak samo dobrze, więc bierzemy położenia rozłożone równo.
          const rowne = rodzaj.ciagly ? [] : kandydaci.filter((k) => k.p > (kandydaci[0]?.p ?? 0) * 0.98);
          const wybrane = rodzaj.ciagly
            ? kandydaci.slice(0, 2)
            : [0, 0.34, 0.67, 1].map((u) => rowne[Math.round(u * (rowne.length - 1))]).filter((k) => k !== undefined);
          for (const k of new Set(wybrane)) dodaj(k.s, ostrozny, aleja !== 0);
        }
      // Nad budynkiem narożnym połacie przecinają się w kosze i naroża, których tu nie liczymy.
      if (wielorodzinny && u.dach !== 'stromy' && t.glebokosc < 20 && t.odstep === minOdstep)
        wynik.push(...ukladyObrzezne(obszar, t.glebokosc, t.odstep).map((skrzydla) => ({ skrzydla, ostrozny })));
    }
  }
  return wynik;
}

/** Budynki dostawione do ścian sąsiadów stojących w granicy: plomby i zabudowa pierzei. */
function ukladyPlombowe(z: Zapytanie, warunki: WarunkiObszaru): Uklad[] {
  const { trakty, waskie } = RODZAJE[z.zabudowa];
  return zestawyScian(z.sciany ?? []).flatMap((zestaw) => {
    const [a] = zestaw as [ScianaWGranicy];
    const kat = a.kat + Math.PI / 2;
    // W pierzei budynek staje w linii sąsiadów, przy samej ulicy, chyba że plan wyznacza linię zabudowy.
    const obszar = pasyScian(zestaw).reduce(
      (o, pas) => przeciecie(o, pas),
      obszarZabudowy(z.dzialka, { ...warunki, przylega: zestaw, przyDrodze: true, slepa: { os: kat } }, z.otoczenie),
    );
    if (pole(obszar) < 60) return [];
    const q = ramkaObszaru(obrocObszar(obszar, -kat));
    const pas = Math.floor((q.maxY - q.minY - 0.02) * 10) / 10;
    const glebokosci = new Set([...waskie, ...trakty, Math.min(pas, 15)].filter((g) => g <= pas && g >= 9));
    return [...glebokosci].flatMap((glebokosc) =>
      [0.01, (pas - glebokosc) / 2, pas - glebokosc].flatMap((przesuniecie) =>
        ([0, 1] as const).flatMap((kotwica): Uklad[] => {
          const [s] = paski(obszar, {
            kat,
            glebokosc,
            odstep: 1000,
            odstepSzczytow: 1000,
            minDlugosc: MIN_PLOMBA,
            maxDlugosc: Math.max(MIN_PLOMBA, z.ustalenia.maksElewacja ?? 66),
            przesuniecie: Math.max(0.01, przesuniecie),
            kotwica,
          });
          if (!s) return [];
          // Skrócony budynek musi dalej przylegać, więc na miejscu zostaje koniec przy sąsiedzie.
          const krotszy = skroc([s], 0.8, MIN_PLOMBA)[0];
          const stoi = (x: Skrzydlo) => zestaw.every((w) => przylega(rzutSkrzydla(x), w));
          if (!stoi(s)) return [];
          return krotszy && stoi(krotszy)
            ? [{ skrzydla: [s], ostrozny: false }]
            : kotwica === 0
              ? [{ skrzydla: [{ ...s, min: s.dlugosc }], ostrozny: false }]
              : [];
        }),
      ),
    );
  });
}

interface Kandydat {
  uklad: Skrzydlo[];
  ostrozny: boolean;
  aleja?: boolean;
  stan: Stan;
  ogranicza: Ograniczenie | null;
  parkowanie: Parkowanie;
  /** Powierzchnia działki pod blok; 0 dla domów, których nie oceniamy pod względem typowości. */
  dzialka: number;
  /** Czy to domy, a nie blok ani budynek użytkowy. */
  dom?: boolean;
}

/** Które liczby kondygnacji sprawdzać: najwyższe oraz progi, przy których zmieniają się przepisy. */
const doSprawdzenia = (maks: number): number[] =>
  [...new Set([maks, maks - 1, maks - 2, Math.ceil(maks / 2), 5, 4, 3, 2, 1])].filter((n) => n >= 1 && n <= maks);

function kandydaci(uklady: Uklady, l: Limity, pr: Program, parkowanie: Parkowanie, maksN: number): Kandydat[] {
  const wynik: Kandydat[] = [];
  for (const [n, lista] of uklady) {
    if (n > maksN) continue;
    for (const uklad of lista) {
      const w = dopasuj(uklad.skrzydla, n, l, pr, parkowanie);
      if (w && uzytkowa(w.stan.powierzchnie) > 0)
        wynik.push({
          uklad: uklad.skrzydla,
          ostrozny: uklad.ostrozny,
          aleja: uklad.aleja,
          ...w,
          parkowanie,
          dzialka: pr.zabudowa === 'wielorodzinna' ? l.powierzchniaDzialki : 0,
          dom: czyDomy(pr.zabudowa),
        });
    }
  }
  return wynik.sort((a, b) => wartoscSzybka(b) - wartoscSzybka(a));
}

/** Rzut typowego i dużego bloku [m²]: 75% i 90% polskich budynków jest mniejsze (src/engine/wzorce.json). */
const [, , , RZUT_TYPOWY, RZUT_DUZY] = WZORCE.blok.rzut as [number, number, number, number, number];

/** Przy podobnym PUM wygrywa układ, jaki naprawdę się buduje: bez olbrzymów i bez dziesiątek małych klocków. */
function typowosc(rzuty: number[], dzialka: number): number {
  const razem = rzuty.reduce((s, r) => s + r, 0) || 1;
  const zaDuzo = Math.max(0, rzuty.length - Math.max(1, razem / RZUT_TYPOWY));
  const zaDuze = rzuty.reduce((s, r) => s + r * Math.log2(Math.max(1, r / RZUT_DUZY)), 0) / razem;
  // Te same metry na mniejszym rzucie to tańsze fundamenty i dach oraz więcej zieleni.
  return (1 - Math.min(0.3, 0.012 * zaDuzo)) * (1 - Math.min(0.3, 0.05 * zaDuze)) * (1 - 0.3 * (razem / dzialka));
}
/** Typowy dom ma dwie kondygnacje, często z poddaszem; parterowy albo trzypiętrowy bierzemy, gdy daje wyraźnie więcej. */
const typowoscDomu = (kondygnacje: number) => (kondygnacje === 2 ? 1 : 0.85);
const wartoscSzybka = (k: Kandydat) =>
  uzytkowa(k.stan.powierzchnie) *
  (k.dzialka
    ? typowosc(
        k.stan.rzuty.map((r) => pole(r)),
        k.dzialka,
      )
    : k.dom
      ? typowoscDomu(k.stan.kondygnacje)
      : 1);

interface Kontekst {
  z: Zapytanie;
  limity: Limity;
  program: Program;
  slonce: PozycjaSlonca[];
  sloncePlacu: PozycjaSlonca[];
}

interface Dopracowany extends Wariant {
  ocena: number;
  /** Układ zmieścił się w całości od razu, więc jego lustrzane odbicie da to samo. */
  bezStrat: boolean;
}

/** Budynki jako bryły: wysokość, cofnięte ostatnie piętro i plac przy dokach. */
function brylyStanu(stan: Stan, pr: Program, z: ZapytanieChlonnosci): Bryla[] {
  const h = wysokoscBudynku(stan.kondygnacje, pr);
  const glebokosc = stan.skrzydla[0]?.glebokosc ?? 12;
  const { cokol } = naddatek(pr.maks);
  const zGora = pr.zabudowa === 'wielorodzinna' && !pr.maks && !pr.dach && stan.kondygnacje >= MODEL.cofnietaOd;
  const p = stan.przekroj;
  const bryly: Bryla[] = stan.rzuty.map((r) => ({
    rzut: r[0] as Pierscien,
    kondygnacje: stan.kondygnacje,
    wysokosc: p && r[0]?.length === 4 ? p.kalenica : h,
    ...(p && r[0]?.length === 4
      ? { dach: { kat: p.kat, okap: p.okap, poddasze: p.poddasze, kalenica: kalenica(r[0]) } }
      : {}),
    glebokosc,
    lokale: liczbaDomow(pr.zabudowa, pole(r) / glebokosc),
    cokol,
    wysokoscKondygnacji: pr.wysokoscKondygnacji,
    cofnieta: zGora ? cofnij(r) : undefined,
    // Prostokąt powstaje zawsze od dłuższej ściany, więc szczyty mają numery 1 i 3.
    ...(stan.skrzydla.length === stan.rzuty.length && r[0]?.length === 4 ? { szczyty: [1, 3] } : {}),
  }));
  for (const [i, q] of stan.skrzydla.entries()) if (q.plac && bryly[i]) bryly[i].plac = rzutPlacu(q);
  for (const b of bryly) {
    const slepe = slepeSciany(b, z);
    if (slepe.length) b.slepe = slepe;
  }
  return bryly;
}

/** Ściany zwrócone do sąsiada i stojące bliżej granicy, niż wolno ścianie z oknami. */
function slepeSciany(b: Bryla, z: ZapytanieChlonnosci): number[] {
  const zOknami = WT.odlegloscOdGranicy({
    kondygnacje: b.kondygnacje,
    wielorodzinny: z.zabudowa === 'wielorodzinna',
    okna: true,
  });
  const boki = z.dzialka.boki.filter((k) => k.sasiedztwo !== 'droga');
  return b.rzut.flatMap((p, i) => {
    const q = b.rzut[(i + 1) % b.rzut.length] as Punkt;
    return boki.some((k) => zwrocona(p, q, k.punkty) && odlegloscDoLinii([[p, q, q]], k.punkty) < zOknami - 0.05)
      ? [i]
      : [];
  });
}

/**
 * Rysuje teren i bada słońce. Gdy parking albo zieleń się nie mieszczą, skraca budynki. W trybie dokładnym
 * szuka potem największej długości, która jeszcze się mieści, żeby nie oddać za dużo.
 */
function dopracuj(k: Kandydat, x: Kontekst, nazwa: string, dokladnie = false, bezZmian = false): Dopracowany {
  const { z, limity: l, program: pr } = x;
  const wielorodzinna = pr.zabudowa === 'wielorodzinna';
  const { ciagly, mieszkalny } = RODZAJE[pr.zabudowa];
  const A = l.powierzchniaDzialki;

  const narysuj = (stan: Stan) => {
    const bryly = brylyStanu(stan, pr, z);

    const teren = zaplanujTeren({
      dzialka: z.dzialka,
      zabudowa: pr.zabudowa,
      bryly,
      stoja: z.stoja,
      kat: stan.skrzydla[0]?.kat ?? 0,
      otoczenie: z.otoczenie,
      parkowanie: k.parkowanie,
      miejsca: stan.miejsca,
      mieszkania: stan.mieszkania,
      garaz: stan.garaz,
      poziomyGarazu: stan.poziomyGarazu,
      sloncePlacu: x.sloncePlacu,
      srodmiejska: !!z.ustalenia.srodmiejska,
      maks: pr.maks,
    });
    const naZiemi = teren.bilans.zielenGrunt + teren.bilans.zielenStrop;
    teren.bilans.zielenDach = zielenNaDachu(
      pr.maks && wielorodzinna,
      stan.powierzchnie.zabudowy,
      l.zielen * A - naZiemi,
    );
    const zielen = (naZiemi + teren.bilans.zielenDach) / A;
    return {
      stan,
      bryly,
      teren,
      zielen,
      zaMaloMiejsc:
        (k.parkowanie === 'naziemne' || !ciagly) &&
        (ciagly ? teren.naziemne < stan.miejsca : teren.bezPodjazdu.length > 0),
      zaMaloZieleni: zielen < l.zielen - 0.003,
    };
  };
  type Rysunek = ReturnType<typeof narysuj>;
  const pasuje = (r: Rysunek) => !r.zaMaloMiejsc && !r.zaMaloZieleni;
  /** Ten sam układ skrócony do ułamka `f` długości. */
  const skrocony = (f: number): Stan | null => {
    const s = skroc(k.stan.skrzydla, f, pr.minDlugosc);
    const st = s.length ? policzStan(s, k.stan.kondygnacje, l, pr, k.parkowanie) : null;
    return st && uzytkowa(st.powierzchnie) > 0 ? st : null;
  };

  let r = narysuj(k.stan);
  const bezStrat = pasuje(r);
  let ogranicza = k.ogranicza;
  let f = 1;
  let zaDuzo = 1;
  for (let proba = 0; !bezZmian && !pasuje(r) && proba < 11; proba++) {
    ogranicza = r.zaMaloMiejsc ? 'miejsca postojowe na terenie' : 'zieleń i parking';
    const skala = r.zaMaloMiejsc
      ? Math.max(A < 5000 ? 0.86 : 0.7, Math.min(0.96, (r.teren.naziemne + 1) / r.stan.miejsca))
      : Math.max(0.85, 1 - (l.zielen - r.zielen) * 1.4);
    let nowy: Stan | null;
    if (ciagly) {
      zaDuzo = f;
      f *= skala;
      nowy = skrocony(f);
    } else {
      // Najpierw znikają domy, do których nie da się dojechać, dopiero potem najmniejsze.
      const zDojazdem = r.stan.skrzydla.filter((_, i) => !r.teren.bezPodjazdu.includes(i));
      const mniej = r.zaMaloMiejsc && zDojazdem.length ? zDojazdem : odejmijDom(r.stan.skrzydla, pr.zabudowa);
      nowy = mniej.length ? policzStan(mniej, r.stan.kondygnacje, l, pr, k.parkowanie) : null;
    }
    // Gdy budynku nie da się już skrócić, zostaje odjęcie kondygnacji.
    if (!nowy && r.stan.kondygnacje > 1)
      nowy = policzStan(r.stan.skrzydla, r.stan.kondygnacje - 1, l, pr, k.parkowanie);
    if (!nowy || uzytkowa(nowy.powierzchnie) <= 0 || (mieszkalny && nowy.mieszkania < 1)) break;
    r = narysuj(nowy);
  }
  if (dokladnie && ciagly && !bezStrat && pasuje(r) && r.stan.kondygnacje === k.stan.kondygnacje)
    for (let i = 0; i < 4 && zaDuzo - f > 0.015; i++) {
      const proba = (f + zaDuzo) / 2;
      const st = skrocony(proba);
      const lepszy = st && uzytkowa(st.powierzchnie) > uzytkowa(r.stan.powierzchnie) ? narysuj(st) : null;
      if (lepszy && pasuje(lepszy)) {
        r = lepszy;
        f = proba;
      } else zaDuzo = proba;
    }
  const { stan, teren, zielen } = r;
  const bryly = teren.bilans.zielenDach > 0 ? r.bryly.map((b) => ({ ...b, zielonyDach: true })) : r.bryly;

  const slonce = zbadajSlonce(bryly, z.otoczenie.budynki, x.slonce, !!z.ustalenia.srodmiejska);
  const p = stan.powierzchnie;
  const stoi = l.stoi ?? { zabudowa: 0, calkowita: 0, domy: 0 };
  const intensywnosc = (p.calkowita + stoi.calkowita) / A;
  const udzialZabudowy = (p.zabudowy + stoi.zabudowa) / A;
  const podziemne = RODZAJE[pr.zabudowa].garaz && k.parkowanie === 'podziemne' ? stan.miejsca : 0;
  const w: Wariant = {
    id: '',
    nazwa,
    bryly,
    powierzchnie: p,
    mieszkania: stan.mieszkania,
    stanowiska: {
      wymagane: stan.miejsca,
      naziemne: teren.naziemne,
      podziemne,
      dostepne: Math.max(1, Math.floor(stan.miejsca * WT.UDZIAL_MIEJSC_DOSTEPNYCH)),
    },
    bilans: teren.bilans,
    zielen,
    intensywnosc,
    udzialZabudowy,
    ogranicza: ogranicza ?? coOgranicza(intensywnosc / l.intensywnosc, udzialZabudowy / l.zabudowa, stan, l),
    teren: teren.teren,
    slonce,
    kontrole: [],
  };
  w.kontrole = kontrole(w, x, teren.braki, slonce);
  const zle = w.kontrole.filter((c) => c.status === 'niespełnione').length;
  const ocena =
    uzytkowa(p) *
    (wielorodzinna
      ? typowosc(
          bryly.map((b) => pole([b.rzut])),
          A,
        )
      : ciagly
        ? 1
        : typowoscDomu(stan.kondygnacje)) *
    (mieszkalny ? 0.75 + 0.25 * Math.min(1, slonce.udzial / 0.7) : 1) *
    0.93 ** teren.braki.length *
    // Niezgodność z przepisem przekreśla wariant, chyba że zgodny byłby o połowę mniejszy.
    0.6 ** zle *
    (mieszkalny ? 1 - 0.3 * Math.min(1, slonce.przeslonieteUdzial * 2) : 1);
  return { ...w, ocena, bezStrat };
}

/** Układ zmieścił się bez skracania: wskazujemy limit wykorzystany prawie w całości albo geometrię. */
function coOgranicza(intensywnosc: number, zabudowa: number, stan: Stan, l: Limity): Ograniczenie {
  if (intensywnosc > 0.95) return 'intensywność zabudowy';
  if (zabudowa > 0.95) return 'powierzchnia zabudowy';
  if (stan.zielen - l.zielen < 0.02) return 'zieleń i parking';
  return stan.kondygnacje >= l.kondygnacje ? 'wysokość' : 'odległości od granic i sąsiadów';
}

/** Światło w mieszkaniach i u sąsiadów. Zależy tylko od budynków, więc można je zbadać przed rysowaniem terenu. */
function kontroleSlonca(z: ZapytanieChlonnosci, bryly: Bryla[], s: ReturnType<typeof zbadajSlonce>): Kontrola[] {
  const wielorodzinny = z.zabudowa === 'wielorodzinna';
  const k: Kontrola[] = [];
  const dodaj = (nazwa: string, ok: boolean | 'uwaga', opis: string, podstawa: string) =>
    k.push({ nazwa, status: ok === 'uwaga' ? 'uwaga' : ok ? 'spełnione' : 'niespełnione', opis, podstawa });
  if (wielorodzinny) {
    // W głębokim trakcie z korytarzem mieszkania są jednostronne, więc słabej strony nie uratuje przewietrzanie.
    const trakt = bryly[0]?.glebokosc ?? 0;
    const jednostronne = trakt > 15.5 && trakt < 20;
    dodaj(
      'Nasłonecznienie mieszkań',
      s.udzial >= 0.85 ? true : s.udzial >= (jednostronne ? 0.7 : 0.4) ? 'uwaga' : false,
      `${proc(s.udzial)} okien ma ${pl(s.wymaganeGodziny, 1)} h słońca w równonoc${
        s.slabeStrony.length ? `; od strony: ${s.slabeStrony.join(', ')} potrzebne mieszkania na dwie strony` : ''
      }`,
      WT.PODSTAWY.naslonecznienie,
    );
  } else if (czyDomy(z.zabudowa))
    dodaj(
      'Nasłonecznienie domów',
      s.bezSlonca === 0,
      s.bezSlonca === 0
        ? `w każdym domu jest pokój z ${pl(s.wymaganeGodziny, 1)} h słońca w równonoc`
        : `w ${s.bezSlonca} z ${bryly.length} budynków żaden pokój nie ma ${pl(s.wymaganeGodziny, 1)} h słońca`,
      WT.PODSTAWY.naslonecznienie,
    );
  if (s.przeslonieteUdzial > 0.02 && z.zabudowa !== 'magazynowa' && z.zabudowa !== 'handlowa') {
    // W domu okna pokoi można przenieść na wolne ściany, w bloku mieszkania są z każdej strony.
    const granica = czyDomy(z.zabudowa) ? 0.5 : 0.15;
    dodaj(
      'Przesłanianie własnych okien',
      s.przeslonieteUdzial < granica ? 'uwaga' : false,
      !czyDomy(z.zabudowa)
        ? `${proc(s.przeslonieteUdzial)} elewacji parteru bez wolnego kąta 60°`
        : `na ${proc(s.przeslonieteUdzial)} ścian parteru sąsiedni budynek stoi za blisko; tam nie planuj okien pokoi`,
      WT.PODSTAWY.przeslanianie,
    );
  }
  if (s.sasiedziZbadani) {
    const zle = s.sasiedziPogorszeni + s.sasiedziPrzeslonieci;
    dodaj(
      'Światło u sąsiadów',
      zle === 0 ? true : s.sasiedziPrzeslonieci > 2 ? false : 'uwaga',
      zle === 0
        ? 'budynek nie zabiera sąsiadom wymaganego światła'
        : `punkty elewacji sąsiadów z zasłoniętym oknem: ${s.sasiedziPrzeslonieci}, ze zbyt krótkim słońcem: ${s.sasiedziPogorszeni}`,
      `${WT.PODSTAWY.przeslanianie}, § 56`,
    );
  }
  return k;
}

function kontrole(w: Wariant, x: Kontekst, braki: string[], s: ReturnType<typeof zbadajSlonce>): Kontrola[] {
  const { z, limity: l } = x;
  const wielorodzinny = z.zabudowa === 'wielorodzinna';
  const n = w.bryly[0]?.kondygnacje ?? 1;
  const h = w.bryly[0]?.wysokosc ?? 0;
  const k: Kontrola[] = [];
  const dodaj = (nazwa: string, ok: boolean | 'uwaga', opis: string, podstawa: string) =>
    k.push({ nazwa, status: ok === 'uwaga' ? 'uwaga' : ok ? 'spełnione' : 'niespełnione', opis, podstawa });

  const zTego = (m2: number, tekst: (v: number) => string) =>
    m2 > 0 ? ` (z tego ${tekst(m2 / l.powierzchniaDzialki)} to, co już stoi)` : '';
  if (l.intensywnosc < Infinity)
    dodaj(
      'Intensywność',
      w.intensywnosc <= l.intensywnosc + 0.005,
      `${pl(w.intensywnosc, 2)} z ${pl(l.intensywnosc, 2)}${zTego(l.stoi?.calkowita ?? 0, (v) => pl(v, 2))}`,
      'plan',
    );
  if (l.zabudowa < Infinity)
    dodaj(
      'Powierzchnia zabudowy',
      w.udzialZabudowy <= l.zabudowa + 0.002,
      `${proc(w.udzialZabudowy)} z ${proc(l.zabudowa)}${zTego(l.stoi?.zabudowa ?? 0, proc)}`,
      'plan',
    );
  dodaj(
    'Zieleń',
    w.zielen >= l.zielen - 0.004,
    `${proc(w.zielen)} przy wymaganych ${proc(l.zielen)}`,
    z.ustalenia.zielen !== undefined ? 'plan' : WT.PODSTAWY.zielen,
  );
  const u = z.ustalenia;
  const min = {
    wysokosc: u.minWysokosc ?? 0,
    kondygnacje: u.minKondygnacje ?? 0,
    intensywnosc: u.minIntensywnosc ?? 0,
  };
  const zaNisko = h < min.wysokosc - 0.01 || n < min.kondygnacje;
  dodaj(
    'Wysokość',
    zaNisko ? false : h <= l.wysokosc + 0.01,
    `${pl(h, 1)} m, ${n} kond.${zaNisko ? `; plan wymaga co najmniej ${[min.wysokosc > 0 && `${pl(min.wysokosc, 1)} m`, min.kondygnacje > 0 && `${min.kondygnacje} kond.`].filter(Boolean).join(' i ')}` : ''}`,
    'plan',
  );
  if (min.intensywnosc && w.intensywnosc < min.intensywnosc - 0.005)
    dodaj(
      'Najmniejsza intensywność',
      false,
      `${pl(w.intensywnosc, 2)}, a plan wymaga co najmniej ${pl(min.intensywnosc, 2)}`,
      'plan',
    );
  const dach = w.bryly[0]?.dach;
  const wymogi = x.program.dach;
  if (dach && wymogi)
    dodaj(
      'Dach',
      dach.okap <= wymogi.okap + 0.01 && dach.kat >= wymogi.kat[0] - 0.01 && dach.kat <= wymogi.kat[1] + 0.01,
      `dwuspadowy ${pl(dach.kat)}°, okap ${pl(dach.okap, 1)} m${wymogi.okap < Infinity ? ` z ${pl(wymogi.okap, 1)} m` : ''}, kalenica ${pl(h, 1)} m${dach.poddasze ? ', ostatnia kondygnacja w poddaszu' : ''}`,
      'plan',
    );
  if (u.maksElewacja) {
    const front = Math.max(...w.bryly.map((b) => pole([b.rzut]) / b.glebokosc));
    if (front > u.maksElewacja + 0.05)
      dodaj('Szerokość elewacji', false, `${pl(front, 1)} m z ${pl(u.maksElewacja, 1)} m`, 'plan');
  }
  if (z.zabudowa === 'szeregowa' && (u.minFront ?? 0) > SEGMENT)
    dodaj(
      'Front działki',
      'uwaga',
      `segment ma ${pl(SEGMENT, 1)} m, a plan wymaga frontu od ${pl(u.minFront ?? 0, 1)} m; domów w szeregu będzie mniej`,
      'plan',
    );

  const obrysy: Obszar = w.bryly.map((b) => b.rzut);
  /** Ściany sąsiadów, do których przylega któryś budynek. */
  const styki = (z.sciany ?? []).filter((s) => obrysy.some((r) => przylega(r, s)));
  let najgorszy = { zapas: Infinity, bok: '', jest: 0, ma: 0 };
  for (const b of z.dzialka.boki) {
    const warunki = warunkiObszaru(z, n, x.program.maks);
    const zOknami = odsuniecie(b, warunki).metry;
    const bez = x.program.maks || warunki.wGranicy?.length ? odsuniecie(b, { ...warunki, slepa: true }).metry : zOknami;
    for (const q of w.bryly) {
      // Budynek przylegający do ściany sąsiada stoi w samej granicy: odległość od tego boku go nie dotyczy.
      if (styki.some((s) => s.bok === b.id && przylega(q.rzut, s))) continue;
      for (const [i, p] of q.rzut.entries()) {
        const k = q.rzut[(i + 1) % q.rzut.length] as Punkt;
        // Mniejsza odległość należy się tylko szczytom bez okien i ścianom, które nie są zwrócone w stronę tego boku.
        const ma = bez < zOknami && (szczyt(q, i) || !zwrocona(p, k, b.punkty)) ? bez : zOknami;
        const jest = odlegloscDoLinii([[p, k, k]], b.punkty);
        if (jest - ma < najgorszy.zapas) najgorszy = { zapas: jest - ma, bok: b.id, jest, ma };
      }
    }
  }
  if (styki.length)
    dodaj(
      'Ściana przy ścianie sąsiada',
      'uwaga',
      `budynek przylega do ściany stojącej w granicy (bok ${[...new Set(styki.map((s) => s.bok))].join(' i ')}); wolno, gdy na całej długości ma za sobą ścianę sąsiada, sam ma tu ścianę przeciwpożarową bez okien, a wysokość zgadza się z planem`,
      WT.PODSTAWY.przySasiedzie,
    );
  dodaj(
    'Odległość od granic',
    najgorszy.zapas > -0.02,
    `najbliżej bok ${najgorszy.bok}: ${pl(najgorszy.jest, 1)} m (min. ${pl(najgorszy.ma, 1)} m)`,
    WT.PODSTAWY.granica,
  );
  if (z.przedLinia) {
    const przed = pole(przeciecie(obrysy, z.przedLinia));
    dodaj(
      'Linia zabudowy',
      przed < 0.3,
      przed < 0.3
        ? `budynki nie przekraczają linii z rysunku planu${z.ustalenia.strefa?.linie.some((q) => q.obowiazujaca) ? '; linia obowiązująca wymaga ściany dokładnie na niej' : ''}`
        : `${pl(przed, 1)} m² budynku wychodzi przed linię z rysunku planu`,
      'plan',
    );
  }
  const hala = z.zabudowa === 'magazynowa';
  if (z.otoczenie.budynki.length) {
    const od = (b: typeof z.otoczenie.budynki) =>
      Math.min(Infinity, ...b.map((q) => odlegloscObszarow(obrysy, q.rzut)));
    const ma = hala ? WT.HALA.odInnych : WT.POZAR.miedzyBudynkami;
    const wGranicy = (q: BudynekSasiada) => !hala && !!z.sciany?.some((s) => s.sasiad === q);
    const wolne = z.otoczenie.budynki.filter((q) => !wGranicy(q));
    const przyGranicy = z.otoczenie.budynki.filter((q) => wGranicy(q) && !styki.some((s) => s.sasiad === q));
    const odGranicznych = od(przyGranicy);
    if (odGranicznych < WT.POZAR.miedzyBudynkami)
      dodaj(
        'Odległość pożarowa od budynku w granicy',
        odGranicznych >= WT.POZAR.odStojacegoWGranicy - 0.02,
        `${pl(odGranicznych, 1)} m od budynku, który stoi w granicy ścianą przeciwpożarową (min. ${WT.POZAR.odStojacegoWGranicy} m)`,
        WT.PODSTAWY.pozar,
      );
    const d = od(wolne);
    if (d < Infinity)
      dodaj(
        z.stoja ? 'Odległość pożarowa od innych budynków' : 'Odległość pożarowa od sąsiadów',
        d >= ma - 0.02,
        `${pl(d, 1)} m (min. ${ma} m)`,
        WT.PODSTAWY.pozar,
      );
    const domy = od(z.otoczenie.budynki.filter((q) => q.mieszkalny));
    if (hala && domy < Infinity)
      dodaj(
        'Hala od budynków mieszkalnych',
        domy >= WT.HALA.odMieszkan - 0.02,
        `${pl(domy, 1)} m (min. ${WT.HALA.odMieszkan} m, gdy hala ma ponad 1000 m²)`,
        WT.PODSTAWY.hala,
      );
  }

  const g = w.stanowiska;
  if (RODZAJE[z.zabudowa].ciagly || g.wymagane)
    dodaj(
      'Miejsca postojowe',
      g.naziemne + g.podziemne >= g.wymagane,
      g.podziemne
        ? `${g.podziemne} w garażu (${w.teren.garaz?.poziomy ?? 1} poz.)`
        : `${g.naziemne} z ${g.wymagane} zmieszczone na terenie`,
      z.ustalenia.miejscNaMieszkanie !== undefined || z.ustalenia.miejscNa100m2 !== undefined ? 'plan' : 'założenie',
    );
  const plac = w.bryly[0]?.plac;
  if (hala && plac)
    dodaj(
      'Plac przy dokach',
      'uwaga',
      `${pl(odleglosc(plac[1] as Punkt, plac[2] as Punkt))} m głębokości; promienie skrętu i drogę pożarową musi potwierdzić projektant`,
      'założenie',
    );
  if (braki.some((b) => b.startsWith('dojazd ciężarówek')))
    dodaj('Dojazd do doków', false, 'ciężarówka nie ma jak wjechać na plac', 'założenie');
  const powZabudowy = w.powierzchnie.zabudowy;
  if (hala && powZabudowy >= 5000)
    dodaj(
      'Decyzja środowiskowa',
      'uwaga',
      powZabudowy >= 10_000
        ? 'potrzebna: hale zajmują co najmniej 1 ha'
        : 'potrzebna, jeśli teren leży w obszarze chronionym (tam próg to 0,5 ha, poza nim 1 ha)',
      przepis('OOS', '§ 3 ust. 1 pkt 54'),
    );
  if (z.zabudowa === 'handlowa' && w.powierzchnie.uslugi > 2000)
    dodaj(
      'Handel wielkopowierzchniowy',
      'uwaga',
      'powyżej 2000 m² powierzchni sprzedaży obiekt może powstać tylko na podstawie planu miejscowego',
      przepis('UPZP', 'art. 14 ust. 6a'),
    );
  if (z.zabudowa === 'biurowa' && n >= 2)
    dodaj('Winda', true, 'wymagana w budynku użyteczności publicznej od 2 kondygnacji', WT.PODSTAWY.winda);
  if (g.podziemne) {
    dodaj(
      'Miejsce doraźnego schronienia',
      'uwaga',
      'garaż podziemny trzeba zaprojektować tak, by dało się w nim urządzić schronienie; to dodatkowy koszt',
      WT.PODSTAWY.schronienie,
    );
    if (!w.teren.garaz?.wjazd)
      dodaj(
        'Zjazd do garażu',
        'uwaga',
        'rampa nie mieści się na terenie, musi wejść w obrys budynku',
        WT.PODSTAWY.stanowisko,
      );
  }
  if (wielorodzinny && w.mieszkania > 20) {
    const zabaw = braki.find((b) => b.startsWith('plac zabaw'));
    dodaj(
      'Plac zabaw',
      !zabaw ? true : w.bryly.length === 1 ? 'uwaga' : false,
      zabaw
        ? `nie mieści się ${zabaw}; ${w.bryly.length === 1 ? 'przy jednym budynku można go pominąć, jeśli do 750 m dojścia jest publiczny plac dwa razy większy od wymaganego (§ 33 ust. 14)' : 'trzeba zmniejszyć zabudowę'}`
        : `${Math.ceil(WT.placZabaw(w.mieszkania))} m²`,
      WT.PODSTAWY.placZabaw,
    );
    const rek = braki.find((b) => b.startsWith('miejsce rekreacyjne'));
    if (w.bryly.length > 1)
      dodaj('Miejsce rekreacyjne', !rek, rek ? `nie mieści się ${rek}` : 'zmieszczone', WT.PODSTAWY.rekreacja);
  }
  if (RODZAJE[z.zabudowa].ciagly && !w.teren.odpady)
    dodaj('Odpady', 'uwaga', 'brak miejsca 10 m od okien; śmietnik trzeba umieścić w budynku', WT.PODSTAWY.odpady);

  k.push(...kontroleSlonca(z, w.bryly, s));
  if (warunkiObszaru(z, n).waska !== undefined)
    dodaj(
      'Wąska działka',
      'uwaga',
      `ściany boczne bez okien, ${pl(WASKA_ODLEGLOSC, 1)} m od granicy; wolno, bo na działce nie mieści się kwadrat 16 × 16 m`,
      WT.PODSTAWY.waskaDzialka,
    );
  if (wielorodzinny && WT.czyWinda(n))
    dodaj('Winda', true, 'wymagana od 3 kondygnacji, uwzględniona w PUM', WT.PODSTAWY.winda);
  return k;
}

/** Ściana szczytowa: tylko ona może być bez okien i stanąć bliżej granicy. */
function szczyt(b: Bryla, i: number): boolean {
  if (b.szczyty) return b.szczyty.includes(i);
  const [p, k] = [b.rzut[i], b.rzut[(i + 1) % b.rzut.length]] as [Punkt, Punkt];
  return b.rzut.length === 4 && odleglosc(p, k) <= b.glebokosc + 0.1 && pole([b.rzut]) / b.glebokosc > b.glebokosc + 1;
}

/**
 * Czy ściana p–k patrzy w stronę boku działki (kąt między nimi poniżej 45°). Obrysy biegną przeciwnie do ruchu
 * wskazówek zegara, więc ściana i granica, na którą ta ściana patrzy, mają ten sam zwrot.
 */
function zwrocona(p: Punkt, k: Punkt, linia: Punkt[]): boolean {
  const L = odleglosc(p, k) || 1;
  for (let i = 1; i < linia.length; i++) {
    const a = linia[i - 1] as Punkt;
    const b = linia[i] as Punkt;
    const M = odleglosc(a, b);
    if (M > 0.5 && ((k.x - p.x) * (b.x - a.x) + (k.y - p.y) * (b.y - a.y)) / (L * M) > Math.SQRT1_2) return true;
  }
  return false;
}

const odlegloscDoLinii = (o: Obszar, linia: { x: number; y: number }[]): number => {
  let m = Infinity;
  for (let i = 1; i < linia.length; i++) {
    const a = linia[i - 1] as { x: number; y: number };
    const b = linia[i] as { x: number; y: number };
    // Odcinek jako zdegenerowany trójkąt wystarcza do pomiaru odległości.
    m = Math.min(m, odlegloscObszarow(o, [[a, b, b]]));
  }
  return m;
};

function policzDzwignie(uklady: Uklady, x: Kontekst, baza: Kandydat, dolicz: (n: number) => Uklad[]): Dzwignia[] {
  const { limity: l, program: pr } = x;
  const najlepszy = (m: Limity, u = uklady, n = l.kondygnacje) =>
    uzytkowa(kandydaci(u, m, pr, baza.parkowanie, n)[0]?.stan.powierzchnie ?? { pum: 0, uslugi: 0 });
  const start = najlepszy(l);
  const wynik: Dzwignia[] = [];
  const sprawdz = (zmiana: string, m: Limity, u?: Uklady, n?: number) => {
    const zysk = najlepszy(m, u, n) - start;
    if (zysk > start * 0.01) wynik.push({ zmiana, pum: Math.round(zysk) });
  };
  if (l.intensywnosc < Infinity)
    sprawdz(`intensywność z ${pl(l.intensywnosc, 2)} na ${pl(l.intensywnosc + 0.2, 2)}`, {
      ...l,
      intensywnosc: l.intensywnosc + 0.2,
    });
  if (l.zabudowa < Infinity)
    sprawdz(`powierzchnia zabudowy z ${proc(l.zabudowa)} na ${proc(l.zabudowa + 0.05)}`, {
      ...l,
      zabudowa: l.zabudowa + 0.05,
    });
  if (l.zielen > 0.1)
    sprawdz(`zieleń z ${proc(l.zielen)} na ${proc(l.zielen - 0.05)}`, { ...l, zielen: l.zielen - 0.05 });
  if (l.miejscNaMieszkanie >= 0.75)
    sprawdz(`parking z ${pl(l.miejscNaMieszkanie, 2)} na ${pl(l.miejscNaMieszkanie - 0.25, 2)} miejsca na mieszkanie`, {
      ...l,
      miejscNaMieszkanie: l.miejscNaMieszkanie - 0.25,
    });
  const wyzej = l.kondygnacje + 1;
  if (wyzej <= RODZAJE[pr.zabudowa].maksKondygnacji)
    sprawdz(
      'jedna kondygnacja więcej',
      { ...l, kondygnacje: wyzej },
      new Map([...uklady, [wyzej, dolicz(wyzej)]]),
      wyzej,
    );
  return wynik.sort((a, b) => b.pum - a.pum).slice(0, 4);
}

const SZACOWANE_WYSOKOSCI =
  'Wysokości części sąsiednich budynków są szacowane, więc cień i przesłanianie to przybliżenie.';

/** Odsunięcie od drogi próbowane, gdy przy zwykłych 5 m nic się nie mieści [m]. */
const BLIZEJ_DROGI = 2;

export function policzChlonnosc(zapytanie: ZapytanieChlonnosci): Chlonnosc {
  const z = przygotuj(zapytanie);
  const wynik = dobierz(z);
  const stan = z.stan;
  if (stan) stan.nadbudowa = ocenNadbudowe(stan, zapytanie.ustalenia, z.dzialka.powierzchnia);
  const los = stan && drugiScenariusz(stan);
  if (los) {
    // Obok „co da się dobudować” zawsze pada pytanie „a gdyby to rozebrać”, i odwrotnie, więc liczymy od razu oba.
    const inaczej = { ...zapytanie.zalozenia, istniejace: los, maksymalny: false };
    const [naj] = dobierz(przygotuj({ ...zapytanie, zalozenia: inaczej })).warianty;
    stan.drugi = {
      los,
      uzytkowa: naj ? uzytkowa(naj.powierzchnie) : 0,
      mieszkania: naj?.mieszkania ?? 0,
      kondygnacje: naj?.bryly[0]?.kondygnacje ?? 0,
    };
  }
  return { ...wynik, istniejace: stan, przedLinia: z.przedLinia };
}

/** Gdy plan dopuszcza oba dachy, dla domu liczymy oba: stromy często daje dodatkowe poddasze. */
function obaDachy(z: Zapytanie): ReturnType<typeof policz> {
  const u = z.ustalenia;
  if (u.dach !== 'dowolny' || !czyDomy(z.zabudowa)) return policz(z);
  const plaski = policz(z);
  const stromy = policz({ ...z, ustalenia: { ...u, dach: 'stromy', wysokosc: u.wysokoscStromy ?? u.wysokosc } });
  const najlepszy = (c: Chlonnosc) => Math.max(0, ...c.warianty.map((v) => uzytkowa(v.powierzchnie)));
  const [a, b] = [najlepszy(plaski), najlepszy(stromy)];
  // Kiedy plan wymienia dachy strome z kątem, a powierzchnia wychodzi ta sama, pokazujemy obie możliwości.
  if (!b || (a && b < a * (u.katDachu ? 0.98 : 1.02))) return plaski;
  const nazwij = (c: Chlonnosc, dach: string) => c.warianty.map((v) => ({ ...v, nazwa: `${v.nazwa}, dach ${dach}` }));
  return {
    ...stromy,
    warianty: [...nazwij(stromy, 'stromy'), ...nazwij(plaski, 'płaski')]
      .sort((p, q) => uzytkowa(q.powierzchnie) - uzytkowa(p.powierzchnie))
      .slice(0, 4)
      .map((v, i) => ({ ...v, id: `W${i + 1}` })),
  };
}

/** Największy dom, jaki proponujemy tylko po to, żeby spełnić najmniejszą intensywność [m² powierzchni użytkowej]. */
const MAKS_DOM = 300;
/**
 * Przy „intensywności od 0,2” typowy dom na dużej działce jest za mały i łamie plan. Zamiast tylko to zgłosić, rysujemy
 * dom dość duży, chyba że ktoś sam podał jego wielkość.
 */
function doNajmniejszejIntensywnosci(z: Zapytanie, w: Chlonnosc): Chlonnosc {
  const min = z.ustalenia.minIntensywnosc;
  if (z.zabudowa !== 'jednorodzinna' || min === undefined || z.zalozenia?.srednieMieszkanie) return w;
  const zaMaly = (v: Wariant) => v.mieszkania === 1 && v.intensywnosc < min - 0.0005;
  const v = w.warianty.find(zaMaly);
  if (!v) return w;
  const brakuje = (min - v.intensywnosc) * z.dzialka.powierzchnia;
  const { pum, calkowita } = v.powierzchnie;
  const srednieMieszkanie = Math.ceil((((calkowita + brakuje) * pum) / calkowita) * 1.03);
  if (srednieMieszkanie > MAKS_DOM) return w;
  const { warianty } = obaDachy({ ...z, zalozenia: { ...z.zalozenia, srednieMieszkanie, ileDomow: 1 } });
  const dachem = (x: Wariant) => !!x.bryly[0]?.dach;
  const wieksze = w.warianty.map((x) => {
    const n = zaMaly(x) ? warianty.find((y) => !zaMaly(y) && dachem(y) === dachem(x)) : undefined;
    return n ? { ...n, id: x.id, nazwa: x.nazwa } : x;
  });
  if (wieksze.every((x, i) => x === w.warianty[i])) return w;
  return {
    ...w,
    warianty: wieksze,
    uwagi: [
      `Plan wymaga intensywności co najmniej ${pl(min, 2)}, więc jeden dom musi tu być większy od typowego: ok. ${pl(srednieMieszkanie)} m² powierzchni użytkowej.`,
      ...w.uwagi,
    ],
  };
}

function dobierz(z: Zapytanie): Chlonnosc {
  const { powody, ...typowo } = obaDachy(z);
  const w = doNajmniejszejIntensywnosci(z, typowo);
  // Sam wariant maksymalny nie wystarcza: to skrajność, a pytanie brzmi, co da się tu zbudować normalnie.
  const zwykle = (c: Chlonnosc) => c.warianty.some((v) => v.id !== 'MAKS');
  if (zwykle(w)) return w;
  if (z.zabudowa === 'szeregowa' && z.ustalenia.liniaZabudowy === undefined) {
    // Płytka działka: szereg trochę głębiej i węższy, a auta przed domami, wprost z ulicy.
    const ustalenia = { ...z.ustalenia, liniaZabudowy: AUTA_PRZED_DOMEM };
    const { powody: _, ...plytko } = obaDachy({ ...z, ustalenia, waskiSzereg: true });
    if (zwykle(plytko))
      return {
        ...plytko,
        uwagi: [
          `Działka jest płytka, więc domy stoją ${pl(AUTA_PRZED_DOMEM, 1)} m od ulicy, a auta parkują przed nimi, z wjazdem wprost z niej. Każdy taki zjazd wymaga zgody zarządcy drogi (${przepis('DROGI', 'art. 29')}).`,
          ...plytko.uwagi,
        ],
      };
  }
  if (z.ustalenia.liniaZabudowy === undefined) {
    // 5 m od drogi to nasze założenie, a nie przepis. Zanim powiemy „nic się nie mieści”, próbujemy bliżej.
    const { powody: _, ...blizej } = obaDachy({
      ...z,
      ustalenia: { ...z.ustalenia, liniaZabudowy: BLIZEJ_DROGI },
    });
    if (zwykle(blizej))
      return {
        ...blizej,
        uwagi: [
          `Budynek mieści się tylko ${BLIZEJ_DROGI} m od granicy z drogą. Przepis na to pozwala (${WT.PODSTAWY.granicaDroga}), ale sprawdź linię zabudowy w planie.`,
          ...blizej.uwagi,
        ],
      };
  }
  if (w.warianty.length) return w;
  // Gdy nie ma czego rysować, najpierw powód, a uwaga o cieniu sąsiadów traci sens.
  const reszta = w.uwagi.filter((u) => u !== SZACOWANE_WYSOKOSCI);
  const brak = wykorzystane(z);
  return { ...w, uwagi: brak ? [brak, ...reszta] : [dlaczegoNic(z, powody), ...coSieZmiesci(z), ...reszta] };
}

/** Budynek, który zostaje, zużył już cały limit: nic się nie dobuduje niezależnie od miejsca na działce. */
function wykorzystane(z: Zapytanie): string | undefined {
  const { zabudowa, calkowita } = z.stan?.zostaje ?? { zabudowa: 0, calkowita: 0 };
  const { intensywnosc = Infinity, zabudowa: maks = Infinity } = z.ustalenia;
  const A = z.dzialka.powierzchnia;
  if (calkowita / A >= intensywnosc * 0.97)
    return `Nic nie dobudujesz: to, co stoi, ma intensywność ok. ${pl(calkowita / A, 2)}, a plan pozwala na ${pl(intensywnosc, 2)}.`;
  if (zabudowa / A >= maks * 0.97)
    return `Nic nie dobudujesz: to, co stoi, zajmuje ${proc(zabudowa / A)} działki, a plan pozwala na ${proc(maks)}.`;
  return undefined;
}

/** Szerokość najszerszego miejsca [m]: dwa razy tyle, o ile da się je zwęzić z każdej strony. */
function najszerzej(o: Obszar): number {
  let [miesci, zaDuzo] = [0, 60];
  for (let i = 0; i < 12; i++) {
    const s = (miesci + zaDuzo) / 2;
    if (pole(odsun(o, -s)) > 0.01) miesci = s;
    else zaDuzo = s;
  }
  return 2 * miesci;
}

/** Jedno zdanie z liczbami, dlaczego na działce nic nie stanie. */
function dlaczegoNic(z: Zapytanie, powody: Set<string>): string {
  const rodzaj = RODZAJE[z.zabudowa];
  const nic = z.stoja
    ? 'Obok tego, co stoi, nie mieści się żaden nowy budynek tego typu'
    : 'Na tej działce nie mieści się żaden budynek tego typu';
  if (powody.size)
    return `${nic}: ściany by się zmieściły, ale ${[...powody].map((p) => CZEGO_BRAKUJE[p]).join(' i ')}.`;
  const miejsce = najszerzej(obszarZabudowy(z.dzialka, warunkiObszaru(z, 1), z.otoczenie));
  if (miejsce < 1) return `${nic}: po odsunięciu od granic, dróg i sąsiednich budynków nie zostaje na niego miejsce.`;
  const plac = rodzaj.plac ? 20 : 0;
  const trzeba = rodzaj.ciagly
    ? Math.min(...rodzaj.trakty, ...rodzaj.waskie) + plac
    : waskaOs(z) !== undefined
      ? MIN_FRONT
      : Math.min(...rzutyDomow(z, 1).flat());
  return miejsce < trzeba
    ? `${nic}: po odsunięciu od granic i sąsiednich budynków zostaje pas szeroki najwyżej na ${pl(miejsce, 1)} m, a ${rodzaj.budynek}${plac ? ' z placem przy dokach' : ''} potrzebuje co najmniej ${pl(trzeba, 1)} m.`
    : `${nic}: zostaje pas szeroki na ${pl(miejsce, 1)} m, ale za krótki albo limity planu są mniejsze niż najmniejszy sensowny budynek.`;
}
const CZEGO_BRAKUJE: Record<string, string> = {
  'Miejsca postojowe': 'zabrakłoby miejsca na wymagane parkingi',
  Zieleń: 'zabrakłoby miejsca na wymaganą zieleń',
  'Dojazd do doków': 'ciężarówki nie miałyby jak wjechać na plac',
};

/** Zamiast „sprawdź inny rodzaj zabudowy” sprawdzamy go sami, przy tych samych limitach. */
function coSieZmiesci(z: Zapytanie): string[] {
  if (z.dzialka.powierzchnia > 10_000) return [];
  const { mieszkalny } = RODZAJE[z.zabudowa];
  const inne = (Object.keys(RODZAJE) as Zabudowa[]).filter(
    (k) => k !== z.zabudowa && RODZAJE[k].mieszkalny === mieszkalny,
  );
  const mieszczaSie = inne.flatMap((zabudowa) => {
    const w = policz({ ...z, zabudowa, zalozenia: { ileDomow: z.zalozenia?.ileDomow, maksymalny: false } }).warianty[0];
    if (!w) return [];
    const ile = w.mieszkania > 1 && czyDomy(zabudowa) ? `${w.mieszkania} dom., razem ` : '';
    return [`${RODZAJE[zabudowa].budynek} (${ile}${pl(uzytkowa(w.powierzchnie))} m² powierzchni użytkowej)`];
  });
  return [
    mieszczaSie.length
      ? `Przy tych samych limitach zmieści się: ${mieszczaSie.join(', ')}. Sprawdź, czy plan to dopuszcza.`
      : z.stoja
        ? 'Inne rodzaje zabudowy z tej grupy też się nie mieszczą.'
        : 'Inne rodzaje zabudowy z tej grupy też się nie mieszczą. Zostaje połączenie z sąsiednią działką.',
  ];
}

const PO_PODZIALE = 'Po podziale działki';
/** Najmniejsza działka na dom, gdy plan każe dzielić, ale nie podaje wielkości: dolna granica z typowych planów [m²]. */
const NOWA_DZIALKA: Partial<Record<Zabudowa, number>> = { jednorodzinna: 600, blizniacza: 350, szeregowa: 200 };
const dzialek = (n: number) =>
  n === 1 ? 'działkę' : n % 10 > 1 && n % 10 < 5 && (n < 10 || n > 20) ? 'działki' : 'działek';

/** Wynik i to, czego zabrakło układom, które odpadły dopiero na rysunku. */
function policz(z: Zapytanie): Chlonnosc & { powody: Set<string> } {
  const { limity, program, parametry, uwagi } = rozstrzygnij(z);
  const wielorodzinna = z.zabudowa === 'wielorodzinna';
  const zbieznosc = zbieznoscPuwg(z.dlugosc, z.szerokosc);
  const x: Kontekst = {
    z,
    limity,
    program,
    slonce: sloncePodczasRownonocy(z.szerokosc, zbieznosc),
    sloncePlacu: sloncePodczasRownonocy(z.szerokosc, zbieznosc, 4, 15),
  };
  const uloz = (n: number) => generujUklady(z, n, wysokoscCienia(n, program));
  const uklady: Uklady = new Map(doSprawdzenia(limity.kondygnacje).map((n) => [n, uloz(n)]));

  const u = z.ustalenia;
  const wybor = u.bezPodziemia ? 'naziemne' : (z.zalozenia?.parkowanie ?? 'auto');
  const strategie: { p: Parkowanie; n: number; nazwa: string; limity?: Limity }[] = [];
  const rodzaj = RODZAJE[z.zabudowa];
  if (u.bezPodziemia && rodzaj.garaz)
    uwagi.push('Plan zakazuje kondygnacji podziemnych, więc wszystkie miejsca postojowe są na terenie.');
  if (!rodzaj.garaz && wybor === 'podziemne')
    uwagi.push('Garażu podziemnego pod tą zabudową program nie liczy, więc miejsca postojowe są na terenie.');
  if (rodzaj.garaz) {
    if (wybor !== 'naziemne') strategie.push({ p: 'podziemne', n: limity.kondygnacje, nazwa: 'Garaż podziemny' });
    if (wybor !== 'podziemne') strategie.push({ p: 'naziemne', n: limity.kondygnacje, nazwa: 'Parking na terenie' });
    if (limity.kondygnacje > 4)
      strategie.push({
        p: wybor === 'naziemne' ? 'naziemne' : 'podziemne',
        n: 4,
        nazwa: 'Do 4 kondygnacji',
      });
  } else if (rodzaj.ciagly) {
    const nazwa = rodzaj.plac ? 'Hala z placem manewrowym' : 'Parking na terenie';
    strategie.push({ p: 'naziemne', n: limity.kondygnacje, nazwa });
  } else {
    const jeden = z.zalozenia?.ileDomow === 1;
    const ileDzialek = z.zalozenia?.ileDzialek ?? 1;
    const dom = { p: 'naziemne' as const, n: limity.kondygnacje };
    // „Na działce jeden budynek mieszkalny”: bez podziału stanie jeden dom, a więcej dopiero na nowych działkach.
    if (u.jedenDom && !jeden) {
      const wolnych = ileDzialek - (z.stan?.zostaje.domy ?? 0);
      if (z.zabudowa === 'jednorodzinna' && wolnych > 0)
        strategie.push({
          ...dom,
          nazwa: ileDzialek > 1 ? `Po jednym domu na ${ileDzialek} działkach` : 'Bez podziału działki',
          limity: { ...limity, minDzialka: 0, maksDomow: Math.min(limity.maksDomow, wolnych) },
        });
      const minDzialka = u.minDzialka ?? NOWA_DZIALKA[z.zabudowa] ?? 0;
      strategie.push({ ...dom, nazwa: PO_PODZIALE, limity: { ...limity, minDzialka } });
      uwagi.push(
        `Plan dopuszcza jeden dom na działce, więc więcej domów wymaga podziału: nowa działka od ${pl(minDzialka)} m²${u.minDzialka ? '' : ' (założenie, bo nie znam wielkości z planu)'}${u.minFront ? `, front od ${pl(u.minFront, 1)} m` : ''}. Każda nowa działka musi mieć dostęp do drogi publicznej (${przepis('NIERUCHOMOSCI', 'art. 93 ust. 3')}), a gmina może naliczyć opłatę adiacencką, do 30% wzrostu wartości (art. 98a). Zgodność podziału z planem potwierdza urząd.`,
      );
    } else strategie.push({ ...dom, nazwa: jeden ? 'Jeden dom' : 'Układ domów' });
  }

  const warianty: Dopracowany[] = [];
  const powody = new Set<string>();
  let glowny: Kandydat | null = null;
  for (const s of strategie) {
    const l = s.limity ?? limity;
    const y: Kontekst = s.limity ? { ...x, limity: l } : x;
    const lista = kandydaci(uklady, l, program, s.p, s.n);
    const pierwszy = lista[0];
    if (!pierwszy) continue;
    if (!glowny || uzytkowa(pierwszy.stan.powierzchnie) > uzytkowa(glowny.stan.powierzchnie)) glowny = pierwszy;
    let naj: Dopracowany | null = null;
    let najKandydat: Kandydat | null = null;
    const pelne = new Set<string>();
    // Na wielu hektarach każdy rysunek trwa dłużej, a układy różnią się coraz mniej.
    const ile = l.powierzchniaDzialki > 20_000 ? 5 : wielorodzinna ? 9 : 16;
    // Układy z drogą wewnętrzną mają mniej domów, więc bez osobnego miejsca przegrałyby z tymi, które zastawiają dojazd.
    const kolejka = lista.some((k) => k.aleja)
      ? [false, true]
          .flatMap((aleja) =>
            roznorodne(
              lista.filter((k) => !!k.aleja === aleja),
              ile,
            ),
          )
          .sort((a, b) => wartoscSzybka(b) - wartoscSzybka(a))
      : roznorodne(lista, ile);
    for (const k of kolejka) {
      // Rysunek terenu i słońce mogą wynik tylko obniżyć, więc słabszych kandydatów nie trzeba już liczyć.
      if (naj && wartoscSzybka(k) <= naj.ocena) continue;
      if (pelne.has(rodzajUkladu(k))) continue;
      const w = dopracuj(k, y, s.nazwa);
      if (w.bezStrat) pelne.add(rodzajUkladu(k));
      // Wariant, który nie mieści parkingu albo zieleni, nie jest wariantem. Zostaje informacja, że się nie da.
      const brak = niemozliwy(w);
      if (brak) {
        powody.add(brak);
        continue;
      }
      if (!naj || w.ocena > naj.ocena) [naj, najKandydat] = [w, k];
    }
    if (naj && najKandydat && !naj.bezStrat) {
      const dokladny = dopracuj(najKandydat, y, s.nazwa, true);
      if (!niemozliwy(dokladny) && dokladny.ocena > naj.ocena) naj = dokladny;
    }
    if (!naj) uwagi.push(`Wariant „${s.nazwa}” nie mieści się na działce przy tych wskaźnikach.`);
    if (naj?.nazwa === PO_PODZIALE) naj.nazwa = `Po podziale na ${naj.mieszkania} ${dzialek(naj.mieszkania)}`;
    const nowyWariant = naj;
    if (
      nowyWariant &&
      !warianty.some((w) => Math.abs(uzytkowa(w.powierzchnie) - uzytkowa(nowyWariant.powierzchnie)) < 1)
    )
      warianty.push(nowyWariant);
  }
  // Pierwszy jest wariant najrozsądniejszy, a nie największy: do „ile się da upchnąć” służy osobny.
  warianty.sort((a, b) => b.ocena - a.ocena);
  warianty.forEach((w, i) => {
    w.id = `W${i + 1}`;
  });
  if (wielorodzinna && z.zalozenia?.maksymalny !== false) {
    const maks = wariantMaksymalny(x, wybor, warianty[0]);
    if (maks) warianty.push(maks);
  }

  const n = warianty[0]?.bryly[0]?.kondygnacje ?? limity.kondygnacje;
  const warunki = warunkiObszaru(z, n);
  if (!z.dzialka.boki.some((b) => b.sasiedztwo === 'droga'))
    uwagi.push('Nie rozpoznano boku od strony drogi. Wjazd narysowano od boku A; wskaż właściwy bok, jeśli jest inny.');
  if (z.otoczenie.budynki.some((b) => b.wysokoscZ === 'szacunek')) uwagi.push(SZACOWANE_WYSOKOSCI);

  return {
    dzialka: z.dzialka,
    zabudowa: z.zabudowa,
    parametry,
    obszarZabudowy: obszarZabudowy(z.dzialka, warunki, z.otoczenie),
    odsuniecia: z.dzialka.boki.map((b) => ({ bok: b.id, ...odsuniecie(b, warunki) })),
    warianty: warianty.map(({ ocena: _, bezStrat: __, ...w }) => w),
    dzwignie: glowny ? policzDzwignie(uklady, x, glowny, uloz) : [],
    uwagi,
    powody,
  };
}

/**
 * „Cwany” wariant: ile da się legalnie upchnąć, gdy każdy przepis wykorzysta się do końca.
 * Niższe kondygnacje, ślepe szczyty bliżej granicy, garaż po granicę, zielony dach i oszczędny rzut.
 */
function wariantMaksymalny(x: Kontekst, wybor: Zalozenia['parkowanie'], zwykly?: Wariant): Dopracowany | null {
  const { z, limity: l } = x;
  const u = z.ustalenia;
  const wysokosci = { wysokoscKondygnacji: Math.min(2.8, x.program.wysokoscKondygnacji), maks: true };
  const kondygnacje =
    u.wysokosc === undefined
      ? l.kondygnacje
      : Math.min(kondygnacjeZWysokosci(u.wysokosc, wysokosci), u.kondygnacje ?? Infinity);
  const limity = { ...l, kondygnacje };
  const uklady: Uklady = new Map(
    [...new Set([kondygnacje, kondygnacje - 1, 4])]
      .filter((n) => n >= 1 && n <= kondygnacje)
      .map((n) => [n, generujUklady(z, n, wysokoscCienia(n, { ...x.program, ...wysokosci }), true)]),
  );
  const srednie = z.zalozenia?.srednieMieszkanie
    ? [z.zalozenia.srednieMieszkanie]
    : // Małe mieszkania dają więcej lokali; gdy ogranicza parking liczony od mieszkania, lepsze są większe.
      [Math.round(z.rynek?.male ?? 40), x.program.srednieMieszkanie];
  const parkowania: Parkowanie[] = wybor === 'auto' ? ['podziemne', 'naziemne'] : [wybor];
  let naj: Dopracowany | null = null;
  for (const srednieMieszkanie of srednie)
    for (const p of parkowania) {
      const y: Kontekst = { ...x, limity, program: { ...x.program, ...wysokosci, srednieMieszkanie } };
      const poPum = kandydaci(uklady, limity, y.program, p, kondygnacje).sort(
        (a, b) => b.stan.powierzchnie.pum - a.stan.powierzchnie.pum,
      );
      for (const k of roznorodne(poPum, l.powierzchniaDzialki > 20_000 ? 6 : 14)) {
        if (naj && k.stan.powierzchnie.pum <= naj.powierzchnie.pum) break;
        // Układ, który zabiera światło sobie albo sąsiadom, odpada, zanim zaczniemy rysować parkingi i place.
        const bryly = brylyStanu(k.stan, y.program, z);
        const slonce = zbadajSlonce(bryly, z.otoczenie.budynki, y.slonce, !!u.srodmiejska);
        if (kontroleSlonca(z, bryly, slonce).some((c) => c.status === 'niespełnione')) continue;
        const w = dopracuj(k, y, 'Maksymalne upakowanie', true);
        if (w.kontrole.some((c) => c.status === 'niespełnione')) continue;
        if (!naj || w.powierzchnie.pum > naj.powierzchnie.pum) naj = { ...w, chwyty: chwyty(w, y, zwykly) };
      }
    }
  // Zysk poniżej 2% nie wart jest osobnego wariantu.
  if (!naj || (zwykly && naj.powierzchnie.pum < zwykly.powierzchnie.pum * 1.02)) return null;
  return { ...naj, id: 'MAKS' };
}

/** Z czego naprawdę wziął się dodatkowy PUM i co się za to płaci. */
function chwyty(w: Wariant, x: Kontekst, zwykly?: Wariant): Chwyt[] {
  const b = w.bryly[0] as Bryla;
  const z = zwykly?.bryly[0];
  /** Najmniejsza odległość budynków od boków danego rodzaju. */
  const blisko = (rodzaj: (s: Sasiedztwo) => boolean) =>
    Math.min(
      Infinity,
      ...x.z.dzialka.boki
        .filter((k) => rodzaj(k.sasiedztwo))
        .flatMap((k) => w.bryly.map((q) => odlegloscDoLinii([q.rzut], k.punkty))),
    );
  const lista: (Chwyt | false)[] = [
    !!z &&
      b.wysokoscKondygnacji < z.wysokoscKondygnacji && {
        co: `kondygnacja ${pl(b.wysokoscKondygnacji, 2)} m zamiast ${pl(z.wysokoscKondygnacji, 2)} m${b.kondygnacje > z.kondygnacje ? `, więc ${b.kondygnacje} kondygnacji zamiast ${z.kondygnacje}` : ''}`,
        podstawa: przepis('WT', '§ 67'),
        haczyk: 'w świetle zostaje ustawowe 2,50 m; mniej miejsca na instalacje',
      },
    blisko((s) => s !== 'droga') <
      WT.odlegloscOdGranicy({ kondygnacje: b.kondygnacje, wielorodzinny: true, okna: true }) - 0.05 && {
      co: `szczyty bez okien, ${WT.odlegloscOdGranicy({ kondygnacje: b.kondygnacje, wielorodzinny: true, okna: false })} m od granicy`,
      podstawa: WT.PODSTAWY.granica,
      haczyk: 'mieszkania narożne tracą okna z drugiej strony',
    },
    x.z.ustalenia.liniaZabudowy === undefined &&
      blisko((s) => s === 'droga') < DOMYSLNA_LINIA_ZABUDOWY - 0.05 && {
        co: `budynek ${pl(
          blisko((s) => s === 'droga'),
          1,
        )} m od granicy z drogą, bo nie podano linii zabudowy`,
        podstawa: WT.PODSTAWY.granicaDroga,
        haczyk: 'sprawdź rysunek planu: linia zabudowy przekreśla ten zysk',
      },
    b.glebokosc > 15 && {
      co: `trakt ${pl(b.glebokosc, 1)} m z korytarzem w środku`,
      podstawa: WT.PODSTAWY.naslonecznienie,
      haczyk: 'mieszkania jednostronne i ciemniejsze w głębi',
    },
    !!w.bilans.zielenDach && {
      co: `zielony dach: ${pl(w.bilans.zielenDach)} m² do bilansu zieleni`,
      podstawa: przepis('UPZP', 'art. 2 pkt 28'),
      haczyk: 'droższy dach; niektóre plany wymagają zieleni na gruncie rodzimym',
    },
    !!w.teren.garaz &&
      pole(w.teren.garaz.obrys) > pole(w.bryly.map((q) => q.rzut)) * 1.02 &&
      Math.min(...x.z.dzialka.boki.map((k) => odlegloscDoLinii(w.teren.garaz?.obrys ?? [], k.punkty))) < 1.4 && {
        co: 'garaż podziemny prawie do granic działki',
        podstawa: przepis('WT', '§ 11 ust. 6'),
        haczyk: 'głęboki wykop przy granicy trzeba zabezpieczyć i uzgodnić z sąsiadami',
      },
    x.program.srednieMieszkanie < 48 && {
      co: `mieszkania średnio ${pl(x.program.srednieMieszkanie)} m²${w.mieszkania <= 20 && w.mieszkania >= 17 ? ', razem najwyżej 20, więc bez placu zabaw' : ''}`,
      podstawa: w.mieszkania <= 20 ? WT.PODSTAWY.placZabaw : przepis('WT', '§ 88'),
      haczyk: 'więcej lokali to więcej miejsc postojowych, jeśli plan liczy je od mieszkania',
    },
    b.kondygnacje >= MODEL.cofnietaOd && {
      co: 'pełna ostatnia kondygnacja, bez cofnięcia',
      podstawa: 'architektura, nie przepis',
      haczyk: 'cięższa bryła; miasto albo konserwator może chcieć cofnięcia',
    },
  ];
  return lista.filter((c): c is Chwyt => c !== false);
}

/** Nazwa kontroli, przez którą wariant w ogóle nie istnieje. */
const niemozliwy = (w: Wariant): string | undefined =>
  w.kontrole.find((c) => c.status === 'niespełnione' && c.nazwa in CZEGO_BRAKUJE)?.nazwa;

/** Cechy, po których odróżniamy układy; lustrzane odbicia mają ten sam rodzaj. */
const rodzajUkladu = (k: Kandydat): string =>
  [
    k.stan.kondygnacje,
    k.stan.rzuty.length,
    k.stan.skrzydla.length,
    zaokr((k.stan.skrzydla[0]?.kat ?? 0) * 6),
    k.uklad[0]?.glebokosc,
    k.ostrozny,
    // Domy mieszczą się w wielu miejscach tak samo dobrze; o podjeździe i słońcu decyduje położenie.
    k.dzialka ? '' : `${zaokr((k.uklad[0]?.x ?? 0) / 4)},${zaokr((k.uklad[0]?.y ?? 0) / 4)}`,
  ].join('/');

/** Kilka najlepszych, ale nie siedem prawie identycznych. */
function roznorodne(lista: Kandydat[], ile: number): Kandydat[] {
  const wynik: Kandydat[] = [];
  const widziane = new Set<string>();
  for (const k of lista) {
    const c = `${rodzajUkladu(k)}/${k.uklad[0]?.kotwica}`;
    if (widziane.has(c)) continue;
    widziane.add(c);
    // Układ odsunięty od sąsiadów ma mniejsze PUM, więc bez osobnego miejsca nigdy nie doszedłby do głosu.
    if (wynik.length >= ile && !(k.ostrozny && wynik.filter((w) => w.ostrozny).length < 3)) continue;
    wynik.push(k);
    if (wynik.length >= ile + 3) break;
  }
  return wynik;
}

/** Czy zagospodarowanie narusza cudzy teren (kontrola używana w testach). */
export const wystajePozaDzialke = (w: Wariant, d: Dzialka): number =>
  [...w.bryly.map((b) => b.rzut), ...w.teren.parkingi.flatMap((p) => p.stanowiska)].reduce(
    (s, r) => s + pole([r]) - pole(przeciecie([r], d.obrys)),
    0,
  );

export { poleUkladu, przepis };
