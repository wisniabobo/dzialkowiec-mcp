import { createHash } from 'node:crypto';
import { czytajDxf } from './cad/dxf.js';
import { odczytajProjekt, type ProjektZDxf } from './cad/projekt.js';
import { znajdzAdres } from './data/adresy.js';
import { budynkiZEwidencji, budynkiZKraju, opiszBudynki, polaczBudynki } from './data/budynki.js';
import { type Ewidencja, ewidencjaWPunkcie } from './data/egib.js';
import { BladZrodla, sprobuj } from './data/http.js';
import { limityZTekstu, type OdczytLimitow } from './data/limity.js';
import { pobierzOtoczenie } from './data/osm.js';
import { doPamieci, zPamieci } from './data/pamiec.js';
import { dokumentyAktu, type StanPlanistyczny, stanPlanistyczny, uchwalyPlanu } from './data/plany.js';
import { rozpoznajSasiedztwo, uprzedzSasiadow } from './data/sasiedztwo.js';
import { type ZnalezioneZapisy, znajdzZapisy } from './data/uchwala.js';
import { type DzialkaEwid, dzialkaWPunkcie, dzialkiPoId, dzialkiPoNazwie, podzialyDzialki } from './data/uldk.js';
import { rozbijObreb, rozwinWybor, skrocDzialki, type Wybor } from './data/wybor.js';
import { type Kategoria, sprawdzZagrozenia, type Zagrozenie } from './data/zagrozenia.js';
import { ocenProjekt } from './engine/chlonnosc.js';
import type { Zabudowa } from './engine/typy.js';
import { type Dzialka, doPuwg, dzialkaZObrysow, kompleksy, ksztalt } from './geo/dzialka.js';
import { odleglosc, type Punkt, polePierscienia, punktWewnetrzny } from './geo/geometria.js';
import { naPuwg, wPolsce, zPuwg92 } from './geo/puwg.js';
import { type Analiza, idAnalizy, type ParametryChlonnosci, policzTeren, type Teren, zapytanie } from './licz.js';

export * from './licz.js';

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
  const adresy = await sprobuj(znajdzAdres(q));
  const naj = adresy.ok ? adresy.dane[0] : undefined;
  if (naj && adresy.ok) {
    // „Dawidy 12” jest w kilku gminach. Bez pytania sprawdzilibyśmy cudzą działkę.
    const bezKodu = (s: string) => s.replace(/,? \d{2}-\d{3}$/, '');
    const inne = adresy.dane.filter(
      (a) =>
        bezKodu(a.opis) === bezKodu(naj.opis) && Math.hypot(a.punkt.x - naj.punkt.x, a.punkt.y - naj.punkt.y) > 800,
    );
    if (!inne.length) return zPunktu(naj.punkt, `adres ${naj.opis}`);
    const dzialki = await Promise.all([naj, ...inne].slice(0, 8).map((a) => sprobuj(dzialkaWPunkcie(a.punkt))));
    const kandydaci = dzialki.flatMap((d) => (d.ok && d.dane ? [d.dane] : []));
    if (kandydaci.length === 1) return zPunktu(naj.punkt, `adres ${naj.opis}`);
    if (kandydaci.length)
      return {
        kandydaci,
        opis: `adres „${bezKodu(naj.opis)}” jest w ${kandydaci.length} miejscowościach o tej nazwie`,
      };
  }
  const o = ulica ? await jakObreb() : null;
  if (o) return o;
  if (!adresy.ok) throw new BladZrodla('Wyszukiwanie', adresy.blad, 503);
  throw new BladZrodla(
    'Wyszukiwanie',
    ulica
      ? `rejestr adresów nie zna „${q.slice(0, 80)}”. Sprawdź numer domu, bo rejestr ma tylko dokładne, np. 10/16 zamiast 10. Pewniejszy jest identyfikator działki, np. 141201_1.0001.6509: znajdziesz go na geoportal.gov.pl po kliknięciu w działkę`
      : `nie znaleziono „${q.slice(0, 80)}”. Podaj identyfikator działki (np. 141201_1.0001.6509), obręb z numerem albo adres z numerem domu`,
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
  const poczatek = Date.now();
  const [ew, osm, budynki, oLukach] = await Promise.all([
    Promise.all(badane.map((e) => sprobuj(ewidencjaWPunkcie(srodekPuwg(dzialkaZObrysow(e.obrysy)))))),
    sprobuj(pobierzOtoczenie(dzialka)),
    sprobuj(budynkiZKraju(dzialka)),
    luki(dzialka, czesci),
    uprzedzSasiadow(dzialka),
  ]);
  // Powiat, który po kilku sekundach nie odpowiedział o samej działce, nie odpowie też o sąsiednich.
  const powiatMilczy = Date.now() - poczatek > 4000 && ew.every((e) => !e.ok || !e.dane);
  const uwagi: string[] = [];
  if (brak.length) uwagi.push(`Nie ma w ewidencji: ${skrocDzialki(brak)}. Policzono bez nich, więc sprawdź numery.`);
  let otoczenie = osm.ok ? osm.dane : null;
  // Pusta odpowiedź ewidencji nie dowodzi, że nic nie stoi: część powiatów nie przekazała jeszcze budynków.
  if (budynki.ok && budynki.dane.length) {
    otoczenie = polaczBudynki(dzialka, budynki.dane, otoczenie);
    if (!osm.ok) uwagi.push('OpenStreetMap nie odpowiada, więc dróg wokół działki nie uwzględniono.');
  } else if (!otoczenie) {
    const zapas = await sprobuj(budynkiZEwidencji(dzialka));
    if (zapas.ok) otoczenie = zapas.dane;
    uwagi.push(
      zapas.ok
        ? 'OpenStreetMap nie odpowiada. Budynki sąsiadów wzięto z mapy ewidencyjnej, a ich wysokości są szacowane.'
        : `${osm.ok ? '' : osm.blad}. Budynków i dróg wokół działki nie uwzględniono.`,
    );
  }
  const [s] = await Promise.all([
    rozpoznajSasiedztwo(dzialka, otoczenie, { ewidencja: !powiatMilczy }),
    otoczenie && opiszBudynki(dzialka, otoczenie),
  ]);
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

const MIESIAC = 30 * 24 * 3_600_000;

/**
 * Stan planistyczny działki. Krajowy rejestr bywa niedostępny po kilka minut, więc ostatnia pełna odpowiedź zostaje
 * na dysku i zastępuje niepełną: plany zmieniają się raz na kilka lat, a nie z godziny na godzinę.
 */
export async function plan(t: Teren): Promise<StanPlanistyczny> {
  const s = await stanPlanistyczny(t.dzialka, t.ewid[0]?.id.slice(0, 6));
  const klucz = `plan-1:${t.ewid.map((e) => e.id).sort()}`;
  if (!s.bledy.length) {
    void doPamieci(klucz, s);
    return s;
  }
  return (await zPamieci<StanPlanistyczny>(klucz, MIESIAC)) ?? s;
}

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

const analizy = new Pamiec<Analiza>(80);
export const analiza = (id: string): Analiza | undefined => analizy.get(id.toLowerCase());

/** Liczy chłonność i zapamiętuje wynik pod krótkim identyfikatorem, żeby raport nie musiał powtarzać danych. */
export function policz(t: Teren, p: ParametryChlonnosci, zrodloLimitow?: string): Analiza {
  // Teren w kilku częściach dostaje identyfikator największej, a każda część trafia do pamięci osobno.
  const jest = t.czesci.length === 1 ? analizy.get(idAnalizy(t, p)) : undefined;
  if (jest) return jest;
  const a = policzTeren(t, p, zrodloLimitow);
  for (const x of a.pozostale) analizy.set(x.id, x);
  return analizy.set(a.id, a);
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

export interface ZrodloUchwaly {
  tytul: string;
  url: string;
  /** Inne adresy tej samej uchwały, gdyby pierwszy zawiódł. */
  zapas?: string[];
  /** Od kiedy obowiązuje. */
  od?: string;
}

/**
 * Uchwały, z których składa się plan. Pierwsza jest ta, którą wskazuje serwis gminy, potem od najnowszej, bo zmiana
 * planu ma pierwszeństwo przed tekstem pierwotnym. Na końcu odnośniki ze strony gminy.
 */
export async function uchwaly(p: StanPlanistyczny): Promise<ZrodloUchwaly[]> {
  const akty = p.mpzp.akty.filter((a) => a.obowiazuje).slice(0, 2);
  const zAktow = await Promise.all(
    akty.map(async (a): Promise<ZrodloUchwaly[]> => {
      const d = await sprobuj(dokumentyAktu(a.strona));
      if (d.ok && d.dane.length)
        return d.dane.map((x) => ({ tytul: x.tytul, url: x.linki[0] as string, zapas: x.linki.slice(1), od: x.od }));
      const w = a.id ? await sprobuj(uchwalyPlanu(a.id)) : null;
      return w?.ok ? w.dane.map((x) => ({ tytul: x.tytul, url: x.linki[0] as string, zapas: x.linki.slice(1) })) : [];
    }),
  );
  const numer = Object.entries(p.mpzp.atrybuty).find(
    ([k, v]) => /^(numer|nr|numer_uchwaly|uchwala|nr uchwały)$/i.test(k) && /\d/.test(v),
  )?.[1];
  const pasuje = (u: ZrodloUchwaly) => !!numer && u.tytul.replace(/\s/g, '').includes(numer.replace(/\s/g, ''));
  const lista = [
    ...zAktow.flat().sort((a, b) => Number(pasuje(b)) - Number(pasuje(a))),
    ...p.mpzp.linki.slice(0, 3).map((url) => ({ tytul: 'Serwis gminy', url })),
  ];
  return lista.filter((x, i) => lista.findIndex((y) => y.url === x.url) === i);
}

export interface LimityPlanu extends OdczytLimitow {
  url: string;
  symbol: string;
}

export interface TrafioneZapisy {
  zrodlo: ZrodloUchwaly;
  /** Uchwały nowsze od tej, w której jest teren. Mogły coś w nim zmienić, więc trzeba je sprawdzić. */
  nowsze: ZrodloUchwaly[];
  zapisy: ZnalezioneZapisy;
}

/** Tyle uchwał jednego planu czytamy, szukając terenu. */
const MAKS_UCHWAL = 4;

/** Szuka zapisów o terenie w kolejnych uchwałach planu. Bez trafienia zwraca to, co było najbliżej. */
export async function zapisyTerenu(
  lista: ZrodloUchwaly[],
  symbol: string,
): Promise<{ trafione?: TrafioneZapisy; najblizsze?: ZnalezioneZapisy; bledy: { url: string; blad: string }[] }> {
  const bledy: { url: string; blad: string }[] = [];
  let najblizsze: ZnalezioneZapisy | undefined;
  for (const zrodlo of lista.slice(0, MAKS_UCHWAL))
    for (const url of [zrodlo.url, ...(zrodlo.zapas ?? [])].slice(0, 2)) {
      const r = await sprobuj(znajdzZapisy(url, symbol));
      if (!r.ok) {
        bledy.push({ url, blad: r.blad });
        continue;
      }
      // Projekt nie obowiązuje, a w źle rozpoznanym skanie cyfry bywają przekręcone: nie bierzemy z nich liczb.
      if (r.dane.w.znaleziono && !r.dane.u.projekt && !r.dane.u.uszkodzony) {
        const nowsze = lista.filter((x) => x !== zrodlo && !!x.od && !!zrodlo.od && x.od > zrodlo.od);
        return { trafione: { zrodlo: { ...zrodlo, url: r.dane.u.url }, nowsze, zapisy: r.dane }, bledy };
      }
      if (!najblizsze || r.dane.skan || r.dane.u.projekt || r.dane.u.uszkodzony) najblizsze = r.dane;
      if (r.dane.u.tekst.length > 5000) break;
    }
  return { najblizsze, bledy };
}

/** Limity z uchwały dla symbolu, który podaje urząd albo użytkownik. Null, gdy brakuje symbolu, linku albo zapisów. */
export async function limityZUchwaly(
  p: StanPlanistyczny,
  zabudowa: Zabudowa,
  symbol: string | undefined = p.mpzp.symbol,
): Promise<LimityPlanu | null> {
  if (!symbol) return null;
  const { trafione } = await zapisyTerenu(await uchwaly(p), symbol);
  if (!trafione) return null;
  const o = limityZTekstu(trafione.zapisy.w, zabudowa, symbol);
  return o.zakaz || o.limity.some((l) => l.pole !== 'parking') ? { ...o, url: trafione.zrodlo.url, symbol } : null;
}
