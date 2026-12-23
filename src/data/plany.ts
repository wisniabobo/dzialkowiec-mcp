import type { PNG } from 'pngjs';
import { type Dzialka, doPuwg } from '../geo/dzialka.js';
import { type Obszar, type Prostokat, type Punkt, punktWewnetrzny, ramkaObszaru, wewnatrz } from '../geo/geometria.js';
import { naBialym, narysujObrys } from '../render/nakladka.js';
import { GODZINA, sprobuj } from './http.js';
import { atrybutyGeoserver, lista, mapa, rysowany, tabelaHtml, wfs, type Xml, xml, zapytajPunkt } from './ogc.js';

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

export type SciezkaPlanistyczna = 'mpzp' | 'wz-mozliwe' | 'wz-poza-ouz' | 'brak-planu-ogolnego' | 'nieustalone';

export interface StanPlanistyczny {
  sciezka: SciezkaPlanistyczna;
  mpzp: { jest: boolean | null; akty: AktPlanu[]; symbol?: string; atrybuty: Record<string, string>; linki: string[] };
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
/** Pola, które urzędy wypełniają tylko dla obowiązujących planów. */
const POLA_PLANU = /uchwal|nazwa ?(mpzp|planu)|obowi[aą]z|dziennik|tytu[lł]/i;

export async function stanPlanistyczny(d: Dzialka): Promise<StanPlanistyczny> {
  const punkty = punktyKontrolne(d);
  const srodek = punkty[0] as Punkt;
  const mpzpWarstwy = 'APP.MPZP.PrawnieWiazacyLubRealizowany,APP.MPZP.WTrakciePrzyjmowania,APP.MPZP.WOpracowaniu';
  const r = { zrodlo: 'Rejestr Urbanistyczny', waznosc: 6 * GODZINA, limitCzasu: 9000, proby: 1 };
  const g = { zrodlo: 'Integracja planów (GUGiK)', waznosc: 6 * GODZINA, limitCzasu: 9000, proby: 1 };
  const [mpzp, pog, projekt, pokrycie, atrybuty, pogG, projektG] = await Promise.all([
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
    sprobuj(pokryciePlanem(d)),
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
  ]);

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
  const obowiazujace = [...akty.values()].filter((a) => a.obowiazuje);

  const pola: Record<string, string> = {};
  if (atrybuty.ok && !/brak (serwisu|wyniku)|server error/i.test(atrybuty.dane))
    for (const t of tabelaHtml(atrybuty.dane)) for (const [k, v] of Object.entries(t)) if (!(k in pola)) pola[k] = v;
  const symbol = Object.entries(pola).find(
    ([k, v]) => /^(oznaczenie|symbol|ozn|oznaczenie terenu|symbol terenu)$/i.test(k.trim()) && SYMBOL.test(v.trim()),
  )?.[1];
  const linki = [...new Set(Object.values(pola).flatMap((v) => v.match(/https?:\/\/[^\s"<>]+/g) ?? []))];

  const wPlanie = pokrycie.ok ? pokrycie.dane > 0.5 : null;
  // Część gmin (np. Kraków) ma plan w atrybutach, ale nie w krajowej mapie pokrycia.
  const zAtrybutow = !!symbol && Object.entries(pola).some(([k, v]) => POLA_PLANU.test(k) && v.length > 3);
  const jest = obowiazujace.length > 0 || wPlanie === true || zAtrybutow ? true : pokrycie.ok && mpzp.ok ? false : null;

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
    : jest === null || !pogZnany
      ? 'nieustalone'
      : uchwalony
        ? uchwalony.ouz
          ? 'wz-mozliwe'
          : 'wz-poza-ouz'
        : 'brak-planu-ogolnego';
  return {
    sciezka,
    mpzp: { jest, akty: [...akty.values()], symbol, atrybuty: pola, linki },
    pog: uchwalony,
    pogProjekt,
    bledy: [mpzp, pog, pokrycie].flatMap((x) => (x.ok ? [] : [x.blad])),
  };
}

const ramkaPuwg = (d: Dzialka, m: number): Prostokat => {
  const b = ramkaObszaru(d.obrys);
  return {
    minX: b.minX + d.poczatek.x - m,
    minY: b.minY + d.poczatek.y - m,
    maxX: b.maxX + d.poczatek.x + m,
    maxY: b.maxY + d.poczatek.y + m,
  };
};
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

/** Jaka część działki leży w granicach obowiązujących planów według mapy pokrycia GUGiK. */
async function pokryciePlanem(d: Dzialka): Promise<number> {
  const r = ramkaPuwg(d, 5);
  const png = await mapa(KIMPZP, 'plany', r, 120, 120, {
    zrodlo: 'Mapa pokrycia planami (GUGiK)',
    waznosc: 6 * GODZINA,
  });
  return udzialWDzialce(png, r, obrysPuwg(d), (i) => rysowany(png, i));
}

export interface RysunekPlanu {
  png: PNG;
  /** Udział działki, na którym rysunek cokolwiek pokazuje. */
  czytelnosc: number;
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
  const czytelnosc = udzialWDzialce(png, r, obrysPuwg(d), (i) => rysowany(png, i));
  const wokol = udzialWDzialce(
    png,
    r,
    [
      [
        { x: r.minX, y: r.minY },
        { x: r.maxX, y: r.minY },
        { x: r.maxX, y: r.maxY },
        { x: r.minX, y: r.maxY },
      ],
    ],
    (i) => rysowany(png, i),
  );
  if (czytelnosc < 0.005 && wokol < 0.01) return null;
  narysujObrys(png, obrysPuwg(d), r);
  return { png, czytelnosc: Math.max(czytelnosc, wokol) };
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
