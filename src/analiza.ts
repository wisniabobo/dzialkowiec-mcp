import { createHash } from 'node:crypto';
import { czytajDxf } from './cad/dxf.js';
import { odczytajProjekt, type ProjektZDxf } from './cad/projekt.js';
import { znajdzAdres } from './data/adresy.js';
import { budynkiZEwidencji } from './data/budynki.js';
import { type Ewidencja, ewidencjaWPunkcie } from './data/egib.js';
import { BladZrodla, sprobuj } from './data/http.js';
import { limityZTekstu, type OdczytanyLimit, type OdczytLimitow } from './data/limity.js';
import { type OtoczenieOsm, pobierzOtoczenie } from './data/osm.js';
import { type StanPlanistyczny, stanPlanistyczny, uchwalyPlanu } from './data/plany.js';
import { rozpoznajSasiedztwo, type Sasiad } from './data/sasiedztwo.js';
import { znajdzZapisy } from './data/uchwala.js';
import { type DzialkaEwid, dzialkaWPunkcie, dzialkiPoId, dzialkiPoNazwie, podzialyDzialki } from './data/uldk.js';
import { rozbijObreb, rozwinWybor, skrocDzialki, type Wybor } from './data/wybor.js';
import { type Kategoria, sprawdzZagrozenia, type Zagrozenie } from './data/zagrozenia.js';
import { ocenProjekt, policzChlonnosc, type ZapytanieChlonnosci } from './engine/chlonnosc.js';
import { RODZAJE } from './engine/rodzaje.js';
import type { Chlonnosc, Ustalenia, Zabudowa, Zalozenia } from './engine/typy.js';
import { mieszkaniaWPowiecie } from './engine/wzorce.js';
import { type Dzialka, doPuwg, dzialkaZObrysow, type Ksztalt, kompleksy, ksztalt, zPuwg } from './geo/dzialka.js';
import {
  odleglosc,
  type Punkt,
  pole,
  polePierscienia,
  przeciecie,
  punktWewnetrzny,
  wewnatrz,
} from './geo/geometria.js';
import { naPuwg, wPolsce, zPuwg92 } from './geo/puwg.js';
import { przepis } from './law/zrodla.js';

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

/** Prosta pamięć z limitem: najstarsze wpisy wypadają pierwsze. */
class Pamiec<T> {
  private m = new Map<string, T>();
  constructor(private maks: number) {}
  get(k: string): T | undefined {
    const v = this.m.get(k);
    if (v !== undefined) {
      this.m.delete(k);
      this.m.set(k, v);
    }
    return v;
  }
  set(k: string, v: T): T {
    this.m.set(k, v);
    if (this.m.size > this.maks) this.m.delete(this.m.keys().next().value as string);
    return v;
  }
  delete(k: string): void {
    this.m.delete(k);
  }
}

export type Trafienie = { wybor: Wybor; opis?: string } | { kandydaci: DzialkaEwid[]; opis: string };

const jedna = (id: string): Wybor => ({ wprost: [id], zakres: [], podzialy: [] });

/** Rozumie identyfikatory (listy i zakresy), „obręb numery”, współrzędne oraz adresy rozdzielone średnikiem. */
export async function odszukaj(zapytanie: string): Promise<Trafienie> {
  const q = zapytanie.trim().replace(/\s+/g, ' ');
  const wybor = rozwinWybor(q);
  if (wybor) return { wybor };

  const kilka = q
    .split(';')
    .map((c) => c.trim())
    .filter(Boolean);
  if (kilka.length > 1) {
    const w: Wybor = { wprost: [], zakres: [], podzialy: [] };
    for (const t of await Promise.all(kilka.map(odszukaj))) {
      if ('kandydaci' in t) return t;
      w.wprost.push(...t.wybor.wprost);
      w.zakres.push(...t.wybor.zakres);
      w.podzialy.push(...t.wybor.podzialy);
    }
    return { wybor: w };
  }

  const wsp = q.match(/^(\d{2}\.\d+)\s*°?\s*[NE]?[,; ]+\s*(\d{2}\.\d+)\s*°?\s*[NE]?$/i);
  if (wsp) {
    const [a, b] = [Number(wsp[1]), Number(wsp[2])];
    const [szer, dl] = a > b ? [a, b] : [b, a];
    return zPunktu(naPuwg(dl, szer), `punkt ${szer}, ${dl}`);
  }

  const jakObreb = async (): Promise<Trafienie | null> => {
    const o = rozbijObreb(q);
    if (!o) return null;
    const r = await sprobuj(dzialkiPoNazwie(`${o.nazwa} ${o.pierwszy}`));
    if (!r.ok || !r.dane.length) return null;
    const [d] = r.dane as [DzialkaEwid];
    if (r.dane.length > 1)
      return {
        kandydaci: r.dane.slice(0, 12),
        opis: `„${o.nazwa} ${o.pierwszy}” pasuje do ${r.dane.length} działek w różnych gminach`,
      };
    const numery = rozwinWybor(o.numery, d.id.slice(0, d.id.length - d.numer.length));
    return { wybor: numery ?? jedna(d.id), opis: `obręb „${o.nazwa}”` };
  };
  const ulica = /,|\b(ul|al|pl|os)\.? /i.test(q);
  if (!ulica) {
    const o = await jakObreb();
    if (o) return o;
  }
  const adresy = await sprobuj(znajdzAdres(q.replace(/\bul\.? /i, '')));
  const naj = adresy.ok ? adresy.dane[0] : undefined;
  if (naj) return zPunktu(naj.punkt, `adres ${naj.opis}`);
  const o = ulica ? await jakObreb() : null;
  if (o) return o;
  if (!adresy.ok) throw new BladZrodla('Wyszukiwanie', adresy.blad, 503);
  throw new BladZrodla(
    'Wyszukiwanie',
    `nie znaleziono „${q.slice(0, 80)}”. Podaj identyfikator działki (np. 141201_1.0001.6509), obręb z numerem albo adres z numerem domu`,
    404,
  );
}

async function zPunktu(p: { x: number; y: number }, opis: string): Promise<Trafienie> {
  if (!wPolsce(p)) throw new BladZrodla('Wyszukiwanie', 'punkt leży poza Polską', 400);
  const d = await dzialkaWPunkcie(p);
  if (!d) throw new BladZrodla('Wyszukiwanie', `w tym miejscu nie ma działki w danych (${opis})`, 404);
  return { wybor: jedna(d.id), opis };
}

const tereny = new Pamiec<Promise<Teren>>(60);

/** Pobiera wskazane działki. Liczba nie jest ograniczona; ogranicza ją tylko czas jednej odpowiedzi. */
async function pobierzWybor(w: Wybor): Promise<{ ewid: DzialkaEwid[]; brak: string[] }> {
  const podzialy = (await Promise.all(w.podzialy.map((m) => podzialyDzialki(m)))).flat();
  const wprost = new Set(w.wprost);
  const wszystkie = [...wprost, ...w.zakres.filter((z) => !wprost.has(z))];
  const p = await dzialkiPoId(wszystkie);
  if (p.zostalo)
    throw new BladZrodla(
      'ULDK (GUGiK)',
      `pobrano ${wszystkie.length - p.zostalo} z ${wszystkie.length} działek. Ponów to samo zapytanie: pobrane są zapamiętane, więc dokończy resztę`,
      503,
    );
  const ewid = [...new Map([...p.dzialki, ...podzialy].map((d) => [d.id, d])).values()];
  const brak = p.brak.filter((id) => wprost.has(id));
  if (!ewid.length)
    throw new BladZrodla(
      'ULDK (GUGiK)',
      `nie ma takich działek: ${skrocDzialki([...p.brak, ...w.podzialy].slice(0, 20))}`,
      404,
    );
  return { ewid, brak };
}

export async function wczytaj(w: Wybor): Promise<Teren> {
  const { ewid, brak } = await pobierzWybor(w);
  const klucz = createHash('sha1')
    .update(`${ewid.map((e) => e.id).sort()}|${brak}`)
    .digest('hex');
  const jest = tereny.get(klucz);
  if (jest) return jest;
  const p = wczytajTeren(ewid, brak);
  tereny.set(klucz, p);
  p.catch(() => tereny.delete(klucz));
  return p;
}

const srodekPuwg = (d: Dzialka) => doPuwg(d, punktWewnetrzny(d.obrys));

/** Najwyżej `ile` działek rozłożonych równo po całej liście, żeby nie pytać o każdą z setek. */
const przekroj = <T>(t: T[], ile: number): T[] =>
  t.length <= ile ? t : Array.from({ length: ile }, (_, i) => t[Math.floor((i * t.length) / ile)] as T);

const MAKS_EWIDENCJI = 24;

/** Czego brakuje między podanymi działkami: cudze działki w środku terenu i to, co rozdziela jego części. */
async function luki(d: Dzialka, czesci: Dzialka[]): Promise<string[]> {
  const nazwij = async (p: Punkt) => {
    const r = await sprobuj(dzialkaWPunkcie(doPuwg(d, p)));
    return r.ok && r.dane ? { id: r.dane.id, pole: r.dane.obrysy.reduce((s, o) => s + polePierscienia(o), 0) } : null;
  };
  const uwagi: string[] = [];
  const otwory = czesci.flatMap((c) => c.obrys.slice(1)).slice(0, 5);
  const wSrodku = (await Promise.all(otwory.map((o) => nazwij(punktWewnetrzny([[...o].reverse()]))))).flatMap(
    (x) => x ?? [],
  );
  if (wSrodku.length)
    uwagi.push(
      `W środku terenu jest działka, której nie podano: ${wSrodku.map((x) => `${x.id} (${Math.round(x.pole)} m²)`).join(', ')}. Jeśli też wchodzi w grę, dopisz ją.`,
    );
  if (czesci.length > 1) {
    const glowna = czesci[0] as Dzialka;
    const miedzy = await Promise.all(
      czesci.slice(1, 5).map(async (c) => {
        let naj = { d: Infinity, p: { x: 0, y: 0 } };
        for (const a of c.obrys.flat())
          for (const b of glowna.obrys.flat()) {
            const o = odleglosc(a, b);
            if (o < naj.d) naj = { d: o, p: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
          }
        return naj.d < 60 ? (await nazwij(naj.p))?.id : undefined;
      }),
    );
    const idy = [...new Set(miedzy.filter((x) => x !== undefined))];
    uwagi.push(
      `Podane działki tworzą ${czesci.length} osobne tereny, które się nie stykają${idy.length ? ` (rozdziela je m.in. ${idy.join(', ')})` : ''}. Wskaźniki planu liczy się dla każdego osobno i tak jest liczona chłonność.`,
    );
  }
  return uwagi;
}

async function wczytajTeren(ewid: DzialkaEwid[], brak: string[]): Promise<Teren> {
  const dzialka = dzialkaZObrysow(ewid.flatMap((e) => e.obrysy));
  const czesci = kompleksy(dzialka);
  const { dlugosc, szerokosc } = zPuwg92(srodekPuwg(dzialka));
  const badane = przekroj(ewid, MAKS_EWIDENCJI);
  const [ew, osm, oLukach] = await Promise.all([
    Promise.all(badane.map((e) => sprobuj(ewidencjaWPunkcie(srodekPuwg(dzialkaZObrysow(e.obrysy)))))),
    sprobuj(pobierzOtoczenie(dzialka)),
    luki(dzialka, czesci),
  ]);
  const uwagi: string[] = [];
  if (brak.length) uwagi.push(`Nie ma w ewidencji: ${skrocDzialki(brak)}. Policzono bez nich, więc sprawdź numery.`);
  let otoczenie = osm.ok ? osm.dane : null;
  if (!otoczenie) {
    const zapas = await sprobuj(budynkiZEwidencji(dzialka));
    if (zapas.ok) otoczenie = zapas.dane;
    uwagi.push(
      zapas.ok
        ? 'OpenStreetMap nie odpowiada. Budynki sąsiadów wzięto z mapy ewidencyjnej, a ich wysokości są szacowane.'
        : `${osm.ok ? '' : osm.blad}. Budynków i dróg wokół działki nie uwzględniono.`,
    );
  }
  const s = await rozpoznajSasiedztwo(dzialka, otoczenie);
  uwagi.push(...s.uwagi, ...oLukach);

  const znane = ew.flatMap((e) => (e.ok && e.dane ? [e.dane] : []));
  const ewidencja: Ewidencja | null = znane.length
    ? {
        id: skrocDzialki(ewid.map((e) => e.id)),
        powierzchnia:
          znane.length === ewid.length && znane.every((e) => e.powierzchnia)
            ? znane.reduce((a, e) => a + (e.powierzchnia ?? 0), 0)
            : undefined,
        wlasnosc: [...new Set(znane.map((e) => e.wlasnosc).filter(Boolean))].join('; ') || undefined,
        uzytki: [...new Set(znane.flatMap((e) => e.uzytki))],
      }
    : null;
  if (ewid.length > badane.length)
    uwagi.push(`Użytki i własność sprawdzono na ${badane.length} z ${ewid.length} działek.`);
  if (
    ewidencja?.powierzchnia &&
    Math.abs(ewidencja.powierzchnia - dzialka.powierzchnia) > Math.max(20, dzialka.powierzchnia * 0.02)
  )
    uwagi.push(
      `Powierzchnia z ewidencji (${ewidencja.powierzchnia} m²) różni się od geometrii (${Math.round(dzialka.powierzchnia)} m²). Wiążący jest wypis z rejestru gruntów.`,
    );
  return {
    ewid,
    nazwa: skrocDzialki(ewid.map((e) => e.id)),
    dzialka,
    czesci,
    wolne: s.wolne,
    ksztalt: ksztalt((czesci[0] as Dzialka).obrys),
    dlugosc,
    szerokosc,
    ewidencja,
    osm: otoczenie,
    dzialkiDrogowe: s.dzialkiDrogowe,
    miasto: /^\d{6}_[1489]\./.test(ewid[0]?.id ?? ''),
    uwagi,
  };
}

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

export const plan = (t: Teren): Promise<StanPlanistyczny> => stanPlanistyczny(t.dzialka);

/** Sprawdzenia ruszają od razu, równolegle z zapytaniem o plan. */
export const zagrozenia = (
  t: Teren,
  p: StanPlanistyczny | null | Promise<StanPlanistyczny | null>,
  zakres?: Kategoria[],
): Promise<Zagrozenie[]> =>
  sprawdzZagrozenia(
    {
      dzialka: t.dzialka,
      ewidencja: t.ewidencja,
      osm: t.osm,
      planowanie: Promise.resolve(p)
        .catch(() => null)
        .then((s) => ({ mpzp: s?.mpzp.jest ?? null, ouz: !!s?.pog?.ouz })),

      miasto: t.miasto,
    },
    zakres,
  );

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

const analizy = new Pamiec<Analiza>(80);
export const analiza = (id: string): Analiza | undefined => analizy.get(id.toLowerCase());

const MAKS_POWIERZCHNIA = 80_000;
/** Skrawków mniejszych niż 100 m² nie liczymy jako osobnych terenów budowlanych. */
const MIN_CZESC = 100;
const MAKS_CZESCI = 6;

/** Liczy chłonność i zapamiętuje wynik pod krótkim identyfikatorem, żeby raport nie musiał powtarzać danych. */
export function policz(t: Teren, p: ParametryChlonnosci, zrodloLimitow?: string): Analiza {
  if (t.czesci.length > 1) {
    const [glowna, ...reszta] = t.czesci.filter((c, i) => i === 0 || c.powierzchnia >= MIN_CZESC).slice(0, MAKS_CZESCI);
    const pozostale = reszta.map((c) => policz(czescTerenu(t, c), p, zrodloLimitow));
    return { ...policz(czescTerenu(t, glowna as Dzialka), p, zrodloLimitow), pozostale };
  }
  if (t.dzialka.powierzchnia > MAKS_POWIERZCHNIA)
    throw new BladZrodla('Chłonność', 'teren ma ponad 8 ha. Podziel go na etapy i policz każdy osobno', 400);
  const id = createHash('sha1')
    .update(JSON.stringify([t.ewid.map((e) => e.id).sort(), p]))
    .digest('hex')
    .slice(0, 6);
  const jest = analizy.get(id);
  if (jest) return jest;
  const wynik = policzChlonnosc(zapytanie(t, p));
  const naKilku = budynekNaKilkuDzialkach(t, wynik);
  if (naKilku) wynik.uwagi.push(naKilku);
  return analizy.set(id, { id, teren: t, parametry: p, wynik, zrodloLimitow, pozostale: [] });
}

function zapytanie(t: Teren, p: ParametryChlonnosci): ZapytanieChlonnosci {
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
    zalozenia: p.zalozenia,
    // Gdy plan podaje linię zabudowy, to ona rozstrzyga o odsunięciu od drogi.
    otoczenie: {
      budynki: t.osm?.budynki ?? [],
      drogi: p.ustalenia.liniaZabudowy === undefined ? (t.osm?.drogi ?? []) : [],
    },
    szerokosc: t.szerokosc,
    dlugosc: t.dlugosc,
    rynek: mieszkaniaWPowiecie(t.ewid[0]?.id),
  };
}

/** Ocenia projekt z pliku DXF przy limitach z wcześniejszej analizy tej samej działki. */
export function ocenRysunek(
  a: Analiza,
  dane: Uint8Array,
  o: { warstwa?: string; kondygnacje?: number },
): { ocena: Analiza; projekt: ProjektZDxf } {
  let projekt: ProjektZDxf;
  try {
    projekt = odczytajProjekt(czytajDxf(dane), a.teren.dzialka, o.warstwa);
  } catch (e) {
    throw new BladZrodla('Rysunek', (e as Error).message, 400);
  }
  const n = o.kondygnacje ?? projekt.kondygnacje;
  if (!n) throw new BladZrodla('Rysunek', 'z pliku nie wynika wysokość budynku. Podaj liczbę kondygnacji', 400);
  const wynik = ocenProjekt(zapytanie(a.teren, a.parametry), projekt.budynki, n);
  const id = createHash('sha1').update(a.id).update(dane).update(JSON.stringify(o)).digest('hex').slice(0, 6);
  return { projekt, ocena: analizy.set(id, { ...a, id, wynik, pozostale: [] }) };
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

export interface ZrodloUchwaly {
  tytul: string;
  url: string;
}

/** Odnośniki do uchwał: najpierw dokumenty z rejestru, potem to, co podaje serwis gminy. */
export async function uchwaly(p: StanPlanistyczny): Promise<ZrodloUchwaly[]> {
  const akty = p.mpzp.akty.filter((a) => a.obowiazuje && a.id).slice(0, 3);
  const dokumenty = await Promise.all(akty.map((a) => sprobuj(uchwalyPlanu(a.id))));
  const lista = [
    ...dokumenty.flatMap((d) =>
      d.ok ? d.dane.map((x) => ({ tytul: x.tytul.slice(0, 140), url: x.linki[0] as string })) : [],
    ),
    ...p.mpzp.linki.slice(0, 3).map((url) => ({ tytul: 'Serwis gminy', url })),
  ];
  return lista.filter((x, i) => lista.findIndex((y) => y.url === x.url) === i);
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

/** Odczytane limity w postaci, której potrzebuje silnik. Limit w metrach kwadratowych przeliczamy na udział działki. */
export function ustaleniaZLimitow(l: OdczytanyLimit[], z: Zabudowa, powierzchnia: number): Ustalenia {
  const v = Object.fromEntries(l.map((x) => [x.pole, x.wartosc])) as Partial<Record<OdczytanyLimit['pole'], number>>;
  const zMetrow = v.zabudowaM2 && powierzchnia > 0 ? Math.min(1, v.zabudowaM2 / powierzchnia) : undefined;
  const zabudowa =
    zMetrow !== undefined && v.zabudowa !== undefined ? Math.min(zMetrow, v.zabudowa) : (v.zabudowa ?? zMetrow);
  const u: Ustalenia = {
    intensywnosc: v.intensywnosc,
    zabudowa,
    zielen: v.zielen,
    wysokosc: v.wysokosc,
    kondygnacje: v.kondygnacje,
    minDzialka: v.minDzialka,
    ...(RODZAJE[z].mieszkalny ? { miejscNaMieszkanie: v.parking } : { miejscNa100m2: v.parking }),
  };
  return Object.fromEntries(Object.entries(u).filter(([, x]) => x !== undefined));
}

export interface LimityPlanu extends OdczytLimitow {
  url: string;
  symbol: string;
}

/** Limity z uchwały dla symbolu, który podaje urząd albo użytkownik. Null, gdy brakuje symbolu, linku albo zapisów. */
export async function limityZUchwaly(
  p: StanPlanistyczny,
  zabudowa: Zabudowa,
  symbol: string | undefined = p.mpzp.symbol,
): Promise<LimityPlanu | null> {
  if (!symbol) return null;
  for (const { url } of (await uchwaly(p)).slice(0, 2)) {
    const r = await sprobuj(znajdzZapisy(url, symbol));
    // Projekt nie obowiązuje, więc nie bierzemy z niego ani jednej liczby.
    if (!r.ok || !r.dane.w.znaleziono || r.dane.u.projekt) continue;
    const o = limityZTekstu(r.dane.w, zabudowa, symbol);
    if (o.limity.some((l) => l.pole !== 'parking')) return { ...o, url: r.dane.u.url, symbol };
  }
  return null;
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
