import type { PNG } from 'pngjs';
import { type Dzialka, doPuwg } from '../geo/dzialka.js';
import {
  type Obszar,
  odlegloscOdBrzegu,
  type Prostokat,
  type Punkt,
  punktWewnetrzny,
  ramkaObszaru,
  wewnatrz,
} from '../geo/geometria.js';
import { naBialym, narysujObrys } from '../render/nakladka.js';
import { adresZRejestru } from './dzienniki.js';
import { GODZINA, json, sprobuj } from './http.js';
import { atrybutyGeoserver, lista, mapa, rysowany, tabelaHtml, wfs, type Xml, xml, zapytajPunkt } from './ogc.js';
import { niebudowlany } from './symbole.js';
import { type LiniaZabudowy, rysunekWektorowy, type TerenPlanu } from './tereny.js';

const REJESTR = 'https://rejestr-urbanistyczny.gov.pl/uslugi-sieciowe';
const INTEGRACJA = 'https://mapy.geoportal.gov.pl/wss/ext';
const KIMPZP = `${INTEGRACJA}/KrajowaIntegracjaMiejscowychPlanowZagospodarowaniaPrzestrzennego`;
const DOBA = 24 * GODZINA;

export interface AktPlanu {
  id: string;
  tytul: string;
  obowiazuje: boolean;
  status: string;
  od?: string;
  strona?: string;
  /** Numer albo tytuł uchwały, gdy zna go tylko serwis gminy. */
  uchwala?: string;
}

export interface StrefaPog {
  symbol: string;
  oznaczenie: string;
  nazwa: string;
  profil: string;
  intensywnosc?: number;
  wysokosc?: number;
  zabudowa?: number;
  zielen?: number;
}

export interface PlanOgolny {
  tytul?: string;
  od?: string;
  strefy: StrefaPog[];
  /** Czy działka leży w obszarze uzupełnienia zabudowy. Od tego zależy możliwość wydania WZ. */
  ouz: boolean;
  srodmiejska: boolean;
  uchwala?: string;
}

export type SciezkaPlanistyczna =
  'mpzp' | 'mpzp-niepewny' | 'wz-mozliwe' | 'wz-poza-ouz' | 'brak-planu-ogolnego' | 'nieustalone';

export interface PlanMiejscowy {
  /** `false` tylko wtedy, gdy rejestr, serwis gminy i rysunek zgodnie nic tu nie mają. */
  jest: boolean | null;
  /** Skąd wiadomo, że plan jest: akt w rejestrze, dane z serwisu gminy albo sam rysunek na działce. */
  dowod?: 'rejestr' | 'gmina' | 'rysunek';
  /** Czy krajowa mapa pokazuje rysunek planu, który może obejmować działkę. */
  rysunek: boolean | null;
  /** Działka leży tuż za granicą planu: tyle metrów od najbliższego terenu na rysunku. */
  planObok?: number;
  akty: AktPlanu[];
  /** Symbol terenu, w którym leży działka; gdy terenów jest kilka, ten, na którym da się budować. */
  symbol?: string;
  /** Tereny na działce i tuż przy niej z dokładnymi granicami. Tylko w gminach, które udostępniają wektory. */
  tereny?: TerenPlanu[];
  linie?: LiniaZabudowy[];
  atrybuty: Record<string, string>;
  linki: string[];
}

export interface StanPlanistyczny {
  sciezka: SciezkaPlanistyczna;
  mpzp: PlanMiejscowy;
  pog: PlanOgolny | null;
  /** Projekt planu ogólnego, gdy uchwalonego jeszcze nie ma. */
  pogProjekt: PlanOgolny | null;
  bledy: string[];
}

const STREFY = ['SW', 'SJ', 'SZ', 'SU', 'SH', 'SP', 'SR', 'SI', 'SN', 'SC', 'SG', 'SO', 'SK'];
const warstwyPog = (stany: string[]) =>
  stany
    .flatMap((s) =>
      ['', 'ObszarUzupelnieniaZabudowy.', 'ObszarZabudowySrodmiejskiej.', ...STREFY.map((z) => `${z}.`)].map(
        (k) => `APP.POG.${k}${s}`,
      ),
    )
    .join(',');

const liczba = (s: string | undefined): number | undefined => {
  const v = Number((s ?? '').replace(',', '.').replace(/[^\d.]/g, ''));
  return Number.isFinite(v) && (s ?? '').trim() !== '' && v > 0 ? v : undefined;
};
const procent = (s: string | undefined) => {
  const v = liczba(s);
  return v === undefined ? undefined : v / 100;
};
const zdanie = (s: string) => {
  const m = s.trim();
  // Rejestr zapisuje nazwy wersalikami.
  return m === m.toUpperCase() ? m.charAt(0) + m.slice(1).toLocaleLowerCase('pl') : m;
};

function strefa(p: Record<string, string>): StrefaPog {
  const oznaczenie = p.Oznaczenie ?? '';
  return {
    oznaczenie,
    symbol: p.Symbol || (oznaczenie.match(/S[A-Z]$/)?.[0] ?? ''),
    nazwa: zdanie(p.Nazwa ?? ''),
    profil: [p['Profil podstawowy'], p['Profil dodatkowy'] && `dodatkowo: ${p['Profil dodatkowy']}`]
      .filter(Boolean)
      .join('; ')
      .toLocaleLowerCase('pl')
      .replace(/,(?=\S)/g, ', '),
    intensywnosc: liczba(p['Maksymalna nadziemna intensywność zabudowy']),
    wysokosc: liczba(p['Maksymalna wysokość zabudowy']),
    zabudowa: procent(p['Maksymalny udział powierzchni zabudowy']),
    zielen: procent(p['Minimalny udział powierzchni biologicznie czynnej']),
  };
}

function planOgolny(odpowiedzi: ReturnType<typeof atrybutyGeoserver>): PlanOgolny | null {
  if (!odpowiedzi.length) return null;
  const akt = odpowiedzi.find((o) => /^APP\.POG\.(Prawnie|WTrakcie|WOprac)/.test(o.warstwa))?.pola;
  const strefy = new Map<string, StrefaPog>();
  for (const o of odpowiedzi)
    if (/^APP\.POG\.S[A-Z]\./.test(o.warstwa)) strefy.set(o.pola.Oznaczenie ?? '', strefa(o.pola));
  if (!akt && !strefy.size) return null;
  return {
    tytul: akt?.Tytuł && zdanie(akt.Tytuł),
    od: akt?.['Wersja obowiązuje od'],
    strefy: [...strefy.values()],
    ouz: odpowiedzi.some((o) => o.warstwa.includes('ObszarUzupelnieniaZabudowy')),
    srodmiejska: odpowiedzi.some((o) => o.warstwa.includes('ObszarZabudowySrodmiejskiej')),
  };
}

/** Te same dane z usługi zbiorczej GUGiK, gdy rejestr nie odpowiada. */
function planOgolnyGugik(t: string): PlanOgolny | null {
  const warstwy = lista(
    (xml(t).FeatureCollection as Xml | undefined)?.featureMember as Xml | Xml[] | undefined,
  ).flatMap((m) => lista(m.Layer as Xml | Xml[] | undefined));
  const pola = warstwy.map((w) => ({
    nazwa: String(w['@Name'] ?? ''),
    p: Object.fromEntries(
      lista(w.Attribute as Xml | Xml[] | undefined).map((a) => [String(a['@Name']), String(a['#text'] ?? '')]),
    ),
  }));
  const strefy = pola.filter((w) => w.nazwa === 'strefaPlanistyczna').map((w) => strefa(w.p));
  if (!strefy.length) return null;
  const akt = pola.find((w) => w.nazwa === 'aktPlanowaniaprzestrzennego')?.p;
  return {
    tytul: akt?.Tytuł,
    strefy,
    ouz: pola.some((w) => w.nazwa === 'obszarUzupelnieniaZabudowy'),
    srodmiejska: pola.some((w) => w.nazwa === 'obszarZabSrodmiejskiej'),
    uchwala: akt?.Uchwała || undefined,
  };
}

/** Punkt w środku i dwa przy skrajach: duża działka bywa podzielona między strefy. */
export function punktyKontrolne(d: Dzialka): Punkt[] {
  const s = punktWewnetrzny(d.obrys);
  const wierzcholki = d.obrys
    .flat()
    .sort((a, b) => Math.hypot(b.x - s.x, b.y - s.y) - Math.hypot(a.x - s.x, a.y - s.y));
  const wynik = [s];
  for (const v of wierzcholki) {
    const p = { x: v.x + (s.x - v.x) * 0.18, y: v.y + (s.y - v.y) * 0.18 };
    if (wewnatrz(p, d.obrys) && wynik.every((q) => Math.hypot(p.x - q.x, p.y - q.y) > 15)) wynik.push(p);
    if (wynik.length === 3) break;
  }
  return wynik.map((p) => doPuwg(d, p));
}

const SYMBOL = /^(?=.{1,14}$)\d{0,3}[.\s-]?[A-Z][A-Za-z]{0,4}([/.\-(]?[A-Za-z0-9]{1,4}\)?){0,3}$/;
/** Pola, które urzędy wypełniają tylko tam, gdzie jest plan. */
const POLA_PLANU = /uchwal|uchwał|nazwa ?(mpzp|planu)|obowi[aą]z|dziennik|tytu[lł]|plan_id/i;
const POLE_SYMBOLU = /^(wr_)?(symbol|oznaczenie|ozn)([ _]?(terenu|jednostki))?$/i;
const NIE_OBOWIAZUJE = /opracowan|projekt|przyst[aą]p|w trakcie|nieobowi|uchylon|archiwal|historycz|uniewa/i;
/** Serwis gminy odpowiedział, ale komunikatem o błędzie: z tego nie wynika, że planu nie ma. */
const BLAD_SERWISU =
  /brak serwisu|server error|exception|could not find layer|can ?not be empty|not offered|invalid layer|internal error/i;
const NIE_UCHWALA =
  /gov\.pl\/(static\/)?zagospodarowanieprzestrzenne|inspire\.ec\.europa|opengis|\.(tiff?|jpe?g|png|gml|zip|xml)($|\?)|legend/i;

export interface OdpowiedzGminy {
  /** `plan`: są dane planu, `pusto`: serwis działa i nic tu nie ma, `blad`: nic z odpowiedzi nie wynika. */
  stan: 'plan' | 'pusto' | 'blad';
  pola: Record<string, string>;
  symbol?: string;
  linki: string[];
  akt?: AktPlanu;
}

/** Każda gmina nazywa pola po swojemu; tu sprowadzamy je do symbolu, tytułu, uchwały i odnośników. */
export function odpowiedzGminy(html: string): OdpowiedzGminy {
  if (BLAD_SERWISU.test(html)) return { stan: 'blad', pola: {}, linki: [] };
  const pola: Record<string, string> = {};
  for (const w of tabelaHtml(html)) {
    const wpisy = Object.entries(w).filter(([k, v]) => k && v && !/^(null|brak|-|n;)$/i.test(v));
    if (wpisy.some(([k, v]) => /^(status|state|etap)/i.test(k) && NIE_OBOWIAZUJE.test(v))) continue;
    for (const [k, v] of wpisy) if (!(k in pola)) pola[k] = v;
  }
  const wpisy = Object.entries(pola);
  const pole = (r: RegExp) => wpisy.find(([k]) => r.test(k.trim()))?.[1];
  // „WR_SYMBOL: BD” bywa skrótem nieba, a pełny symbol stoi w „OZNACZENIE_TERENU”, więc wygrywa nazwa z „terenu”.
  const symbol = wpisy
    .filter(([k, v]) => POLE_SYMBOLU.test(k.trim()) && SYMBOL.test(v.trim()) && !/^bd$/i.test(v.trim()))
    .sort((a, b) => Number(/terenu/i.test(b[0])) - Number(/terenu/i.test(a[0])))[0]?.[1];
  const linki = wpisy
    .filter(([k]) => !/rysun|raster|legend|mapa|załącznik graf/i.test(k))
    .flatMap(([k, v]) => (v.match(/https?:\/\/[^\s"<>\]]+/g) ?? []).map((url) => ({ k: `${k} ${v}`, url })))
    .filter((l) => !NIE_UCHWALA.test(l.url))
    .sort((a, b) => Number(/uchwa[lł]|tekst/i.test(b.k)) - Number(/uchwa[lł]|tekst/i.test(a.k)));
  const jest = !!symbol || wpisy.some(([k, v]) => POLA_PLANU.test(k) && v.length > 3);
  const uchwala = pole(/^(dokumentuchwalajacy|numer_uchwaly|nr[ _]uchwa[lł]y|uchwa[lł]a)$/i);
  return {
    stan: jest ? 'plan' : 'pusto',
    pola,
    symbol: symbol?.trim(),
    linki: [...new Set(linki.map((l) => l.url))],
    akt: jest
      ? {
          id: pole(/^gml_?id$/i) ?? '',
          tytul: pole(/^(tytulalternatywny|tytu[lł]|nazwa([ _]?(planu|mpzp))?|name)$/i) ?? '',
          obowiazuje: true,
          status: 'według serwisu gminy',
          od: pole(/^(obowi[aą]zuje[ _]?od|data[ _]?wejscia)$/i),
          uchwala: uchwala && !/^https?:/.test(uchwala) ? uchwala : undefined,
        }
      : undefined,
  };
}

/** Od takiej części działki teren budowlany jest ważniejszy niż większa od niego droga albo zieleń. */
const ZNACZACY = 0.15;
const glownyTeren = (t: TerenPlanu[]): TerenPlanu | undefined =>
  t.find((x) => x.udzial >= ZNACZACY && !niebudowlany(x.symbol)) ?? t[0];

/** `gmina`: sześć cyfr kodu TERYT; bez niego nie pytamy o wektorowe rysunki planów. */
export async function stanPlanistyczny(d: Dzialka, gmina = ''): Promise<StanPlanistyczny> {
  const punkty = punktyKontrolne(d);
  const srodek = punkty[0] as Punkt;
  const mpzpWarstwy = 'APP.MPZP.PrawnieWiazacyLubRealizowany,APP.MPZP.WTrakciePrzyjmowania,APP.MPZP.WOpracowaniu';
  const r = { zrodlo: 'Rejestr Urbanistyczny', waznosc: 6 * GODZINA, limitCzasu: 9000, proby: 1 };
  const g = { zrodlo: 'Integracja planów (GUGiK)', waznosc: 6 * GODZINA, limitCzasu: 9000, proby: 1 };
  const [mpzp, pog, projekt, rysunek, atrybuty, pogG, projektG, wektory] = await Promise.all([
    sprobuj(Promise.all(punkty.map((p) => zapytajPunkt(`${REJESTR}/wms-mpzp/wms`, mpzpWarstwy, p, 'text/plain', r)))),
    sprobuj(
      Promise.all(
        punkty.map((p) =>
          zapytajPunkt(`${REJESTR}/wms-pog/wms`, warstwyPog(['PrawnieWiazacyLubRealizowany']), p, 'text/plain', r),
        ),
      ),
    ),
    sprobuj(
      zapytajPunkt(
        `${REJESTR}/wms-pog/wms`,
        warstwyPog(['WTrakciePrzyjmowania', 'WOpracowaniu']),
        srodek,
        'text/plain',
        r,
      ),
    ),
    sprobuj(rysunekPlanu(d)),
    sprobuj(zapytajPunkt(KIMPZP, 'plany', srodek, 'text/html', g)),
    sprobuj(
      zapytajPunkt(
        `${INTEGRACJA}/PlanyOgolneGmin`,
        'strefaPlanistyczna,obszarUzupelnieniaZabudowy,obszarZabSrodmiejskiej,aktPlanowaniaprzestrzennego',
        srodek,
        'text/xml',
        g,
      ),
    ),
    sprobuj(
      zapytajPunkt(
        `${INTEGRACJA}/ProjektowanePlanyOgolneGmin`,
        'strefaPlanistyczna,obszarUzupelnieniaZabudowy,obszarZabSrodmiejskiej',
        srodek,
        'text/xml',
        g,
      ),
    ),
    sprobuj(rysunekWektorowy(d, gmina)),
  ]);
  const w = wektory.ok ? wektory.dane : null;

  const akty = new Map<string, AktPlanu>();
  if (mpzp.ok)
    for (const o of mpzp.dane.flatMap(atrybutyGeoserver)) {
      const p = o.pola;
      if (p.Identyfikator)
        akty.set(p.Identyfikator, {
          id: p.Identyfikator,
          tytul: zdanie(p.Tytuł ?? ''),
          obowiazuje: o.warstwa.includes('PrawnieWiazacy'),
          status: (p.Status ?? '').toLocaleLowerCase('pl'),
          od: p['Wersja obowiązuje od'],
          strona: p['Link do Rejestru Urbanistycznego'],
        });
    }
  const serwis: OdpowiedzGminy = atrybuty.ok
    ? odpowiedzGminy(atrybuty.dane)
    : { stan: 'blad', pola: {}, linki: [], symbol: undefined };
  const wRejestrze = [...akty.values()].some((a) => a.obowiazuje);
  const uchwala = w?.uchwala;
  if (!wRejestrze && serwis.akt) akty.set(serwis.akt.id || 'gmina', serwis.akt);
  else if (!wRejestrze && w)
    akty.set('gmina', {
      id: '',
      tytul: uchwala?.nazwa ?? '',
      obowiazuje: true,
      status: 'według serwisu gminy',
      od: uchwala?.od,
      uchwala: uchwala?.numer,
    });

  // Trzy niezależne dowody. Rejestr jest niepełny, a serwisy gmin odpowiadają „brak wyniku” także tam, gdzie na
  // działce leży rysunek planu, więc „nie ma planu” wolno napisać dopiero, gdy milczą wszystkie trzy.
  const naDzialce = rysunek.ok ? (rysunek.dane?.wDzialce ?? 0) : null;
  const dowod = wRejestrze
    ? 'rejestr'
    : serwis.stan === 'plan' || w
      ? 'gmina'
      : naDzialce !== null && naDzialce >= 0.5
        ? 'rysunek'
        : undefined;
  // Rysunek jest obok, a na działce pusto. Jeśli serwis gminy zna plan tam, gdzie coś narysowano, to jego „brak
  // wyniku” na działce jest wiarygodny: plan kończy się przed nią.
  const obok = rysunek.ok && (naDzialce ?? 1) < 0.002 ? rysunek.dane?.obok : undefined;
  const pozaPlanem =
    !dowod && serwis.stan === 'pusto' && obok
      ? await sprobuj(zapytajPunkt(KIMPZP, 'plany', obok.punkt, 'text/html', g)).then(
          (x) => x.ok && odpowiedzGminy(x.dane).stan === 'plan',
        )
      : false;
  const slad = rysunek.ok ? !!rysunek.dane && !pozaPlanem : null;
  const jest = dowod ? true : mpzp.ok && serwis.stan === 'pusto' && slad === false ? false : null;

  let uchwalony = pog.ok ? planOgolny(pog.dane.flatMap(atrybutyGeoserver)) : null;
  const zGugik = pogG.ok ? planOgolnyGugik(pogG.dane) : null;
  if (!uchwalony) uchwalony = zGugik;
  else if (zGugik?.uchwala) uchwalony.uchwala = zGugik.uchwala;
  const pogProjekt = uchwalony
    ? null
    : ((projekt.ok ? planOgolny(atrybutyGeoserver(projekt.dane)) : null) ??
      (projektG.ok ? planOgolnyGugik(projektG.dane) : null));

  const pogZnany = pog.ok || pogG.ok;
  const sciezka: SciezkaPlanistyczna = jest
    ? 'mpzp'
    : slad
      ? 'mpzp-niepewny'
      : jest === null || !pogZnany
        ? 'nieustalone'
        : uchwalony
          ? uchwalony.ouz
            ? 'wz-mozliwe'
            : 'wz-poza-ouz'
          : 'brak-planu-ogolnego';
  return {
    sciezka,
    mpzp: {
      jest,
      dowod,
      rysunek: slad,
      planObok: pozaPlanem ? Math.round(obok?.odleglosc ?? 0) : undefined,
      akty: [...akty.values()],
      symbol: (w && glownyTeren(w.tereny)?.symbol) ?? serwis.symbol,
      tereny: w?.tereny,
      linie: w?.linie,
      atrybuty: uchwala ? { ...serwis.pola, numer_uchwaly: uchwala.numer } : serwis.pola,
      linki: serwis.linki,
    },
    pog: uchwalony,
    pogProjekt,
    bledy: [mpzp, pog, rysunek].flatMap((x) => (x.ok ? [] : [x.blad])),
  };
}

const obrysPuwg = (d: Dzialka): Obszar => d.obrys.map((r) => r.map((p) => doPuwg(d, p)));

/** Udział pikseli spełniających warunek w granicach działki. */
export function udzialWDzialce(png: PNG, r: Prostokat, obrys: Obszar, warunek: (i: number) => boolean): number {
  let w = 0;
  let tak = 0;
  for (let y = 0; y < png.height; y++)
    for (let x = 0; x < png.width; x++) {
      const p = {
        x: r.minX + ((x + 0.5) / png.width) * (r.maxX - r.minX),
        y: r.maxY - ((y + 0.5) / png.height) * (r.maxY - r.minY),
      };
      if (!wewnatrz(p, obrys)) continue;
      w++;
      if (warunek(y * png.width + x)) tak++;
    }
  return w ? tak / w : 0;
}

export interface RysunekPlanu {
  png: PNG;
  /** Udział działki, na którym rysunek cokolwiek pokazuje. */
  wDzialce: number;
  /** Najbliższe miejsce poza działką, w którym coś narysowano (PUWG 1992), i odległość od granicy działki [m]. */
  obok?: { punkt: Punkt; odleglosc: number };
}

/** Wycinek rysunku planu z obrysem działki. Model odczytuje z niego symbol, gdy urząd nie podaje atrybutów. */
export async function rysunekPlanu(d: Dzialka, rozmiar = 640): Promise<RysunekPlanu | null> {
  const b = ramkaObszaru(d.obrys);
  const bok = Math.max(b.maxX - b.minX, b.maxY - b.minY);
  const m = Math.max(35, bok * 0.35);
  const s = { x: (b.minX + b.maxX) / 2 + d.poczatek.x, y: (b.minY + b.maxY) / 2 + d.poczatek.y };
  const pol = bok / 2 + m;
  const r = { minX: s.x - pol, minY: s.y - pol, maxX: s.x + pol, maxY: s.y + pol };
  const surowy = await mapa(
    KIMPZP,
    'raster,wektor-str,wektor-lzb,wektor-pow,wektor-lin,wektor-pkt,granice',
    r,
    rozmiar,
    rozmiar,
    {
      zrodlo: 'Rysunek planu (GUGiK)',
      waznosc: DOBA,
      limitCzasu: 15_000,
    },
  );
  const png = naBialym(surowy);
  const wDzialce = udzialWDzialce(png, r, obrysPuwg(d), (i) => rysowany(png, i));
  // Część miast rysuje same cienkie linie i symbole, więc liczą się pojedyncze piksele, a nie zajęta powierzchnia.
  let narysowane = 0;
  let obok: RysunekPlanu['obok'];
  const obrys = obrysPuwg(d);
  const srodek = doPuwg(d, punktWewnetrzny(d.obrys));
  for (let i = 0; i < png.width * png.height; i++) {
    if (!rysowany(png, i)) continue;
    narysowane++;
    if (narysowane % 5) continue;
    const p = {
      x: r.minX + (((i % png.width) + 0.5) / png.width) * (r.maxX - r.minX),
      y: r.maxY - ((Math.floor(i / png.width) + 0.5) / png.height) * (r.maxY - r.minY),
    };
    if (wewnatrz(p, obrys)) continue;
    const o = odlegloscOdBrzegu(p, obrys);
    if (o > 3 && o < (obok?.odleglosc ?? Infinity)) {
      // Kilka metrów za linią: na samej granicy terenów serwis gminy mógłby trafić w pustkę.
      const k = 4 / Math.max(1, Math.hypot(p.x - srodek.x, p.y - srodek.y));
      obok = { odleglosc: o, punkt: { x: p.x + (p.x - srodek.x) * k, y: p.y + (p.y - srodek.y) * k } };
    }
  }
  if (narysowane < rozmiar / 8) return null;
  narysujObrys(png, obrys, r);
  return { png, wDzialce, obok };
}

/** Od aktu w rejestrze do adresów uchwały: dokument uchwalający i zmieniające. */
export async function uchwalyPlanu(
  idAktu: string,
  rodzaj: 'mpzp' | 'pog' = 'mpzp',
): Promise<{ tytul: string; linki: string[] }[]> {
  const baza = `${REJESTR}/app-${rodzaj}/wfs`;
  const o = { zrodlo: 'Rejestr Urbanistyczny', waznosc: DOBA };
  const [akt] = await wfs(baza, { TYPENAMES: `app-${rodzaj}:AktPlanowaniaPrzestrzennego`, RESOURCEID: idAktu }, o);
  if (!akt) return [];
  const odn = ['dokumentUchwalajacy', 'dokumentZmieniajacy']
    .flatMap((k) => lista(akt[k] as Xml | Xml[] | undefined))
    .map((x) => String(x['@href'] ?? '').split('/DokumentFormalny/')[1])
    .filter((x): x is string => !!x)
    .map((x) => x.replaceAll('/', '_'))
    .slice(0, 4);
  if (!odn.length) return [];
  const dok = await wfs(baza, { TYPENAMES: `app-${rodzaj}:DokumentFormalny`, RESOURCEID: odn.join(',') }, o);
  return dok
    .map((x) => ({
      tytul: String(x.tytul ?? ''),
      linki: lista(x.lacze as string | string[] | undefined)
        .map(String)
        .sort((a, b) => Number(/dziennik|\.pdf/i.test(b)) - Number(/dziennik|\.pdf/i.test(a))),
    }))
    .filter((x) => x.linki.length);
}

/** Uchwała, z której składa się plan: pierwotna albo zmieniająca. */
export interface DokumentPlanu {
  tytul: string;
  /** Od kiedy obowiązuje (RRRR-MM-DD). */
  od?: string;
  /** Adresy treści, od najwygodniejszego: lekki plik z urzędu, potem dziennik urzędowy. */
  linki: string[];
}

interface SzczegolyDokumentu {
  title?: string;
  effectiveDate?: string;
  identificationNumber?: string;
  officialJournalLabel?: string;
  links?: string[];
}

const DETALE = 'https://rejestr-urbanistyczny.gov.pl/api/public/published-details';
const MAKS_DOKUMENTOW = 7;

/**
 * Wszystkie uchwały składające się na plan, od najnowszej. Plan bywa zmieniany kilka razy, a nowsza uchwała ma
 * pierwszeństwo, więc sama pierwotna to za mało. Numer aktu bierzemy z odnośnika, który podaje mapa rejestru.
 */
export async function dokumentyAktu(strona: string | undefined): Promise<DokumentPlanu[]> {
  const nr = strona?.match(/\/details\/\w+\/(\d+)/)?.[1];
  if (!nr) return [];
  const o = { zrodlo: 'Rejestr Urbanistyczny', waznosc: DOBA, limitCzasu: 9000 };
  const akt = await json<{ documentsSection?: { documentId: number; typeName?: string }[] }>(`${DETALE}/${nr}`, o);
  const uchwaly = (akt.documentsSection ?? [])
    .filter((d) => /^uchwał/i.test(d.typeName ?? '') && !/przystąpieni|rozpatrzeni|wezwani/i.test(d.typeName ?? ''))
    .slice(0, MAKS_DOKUMENTOW);
  const wynik = await Promise.all(
    uchwaly.map(async (u): Promise<DokumentPlanu | null> => {
      const s = await sprobuj(json<SzczegolyDokumentu>(`${DETALE}/${nr}/documents/${u.documentId}`, o));
      if (!s.ok) return null;
      const d = s.dane;
      const zUrzedu = (d.links ?? []).filter((l) => /^https?:/.test(l) && !NIE_UCHWALA.test(l) && !NIE_TRESC.test(l));
      const zDziennika = adresZRejestru(d.officialJournalLabel ?? '', d.identificationNumber ?? '');
      const linki = [...zUrzedu.filter((l) => !/akt\.pdf$/i.test(l)), ...(zDziennika ? [zDziennika] : []), ...zUrzedu];
      return { tytul: d.title ?? u.typeName ?? '', od: d.effectiveDate, linki: [...new Set(linki)] };
    }),
  );
  return wynik
    .filter((d): d is DokumentPlanu => !!d?.linki.length)
    .sort((a, b) => (b.od ?? '').localeCompare(a.od ?? ''));
}
/** Odnośniki do rysunków, załączników i strony samego rejestru, który pokazuje plik dopiero w przeglądarce. */
const NIE_TRESC = /\/repository\/|[_-]?zal[_-]?\d|zalacznik|rysunek|legenda|informacje-o-publikacji/i;
