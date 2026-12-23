import { createHash } from 'node:crypto';
import { znajdzAdres } from './data/adresy.js';
import { budynkiZEwidencji } from './data/budynki.js';
import { type Ewidencja, ewidencjaWPunkcie } from './data/egib.js';
import { BladZrodla, sprobuj } from './data/http.js';
import { type OtoczenieOsm, pobierzOtoczenie } from './data/osm.js';
import { type StanPlanistyczny, stanPlanistyczny } from './data/plany.js';
import { rozpoznajSasiedztwo } from './data/sasiedztwo.js';
import { type DzialkaEwid, dzialkaPoId, dzialkaWPunkcie, dzialkiPoNazwie, wzorIdentyfikatora } from './data/uldk.js';
import { type Kategoria, sprawdzZagrozenia, type Zagrozenie } from './data/zagrozenia.js';
import { policzChlonnosc, type ZapytanieChlonnosci } from './engine/chlonnosc.js';
import type { Chlonnosc, Ustalenia, Zabudowa, Zalozenia } from './engine/typy.js';
import { type Dzialka, doPuwg, dzialkaZObrysow, type Ksztalt, ksztalt } from './geo/dzialka.js';
import { punktWewnetrzny } from './geo/geometria.js';
import { naPuwg, wPolsce, zPuwg92 } from './geo/puwg.js';

export interface Teren {
  ewid: DzialkaEwid[];
  dzialka: Dzialka;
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

export type Trafienie = { idy: string[]; opis?: string } | { kandydaci: DzialkaEwid[]; opis: string };

/** Rozumie identyfikator (także kilka naraz), „obręb numer”, współrzędne i adres. */
export async function odszukaj(zapytanie: string): Promise<Trafienie> {
  const q = zapytanie.trim().replace(/\s+/g, ' ');
  const czesci = q.split(/[\s,;+]+/).filter(Boolean);
  if (czesci.length && czesci.every((c) => wzorIdentyfikatora.test(c))) return { idy: [...new Set(czesci)] };

  const wsp = q.match(/^(\d{2}\.\d+)\s*°?\s*[NE]?[,; ]+\s*(\d{2}\.\d+)\s*°?\s*[NE]?$/i);
  if (wsp) {
    const [a, b] = [Number(wsp[1]), Number(wsp[2])];
    const [szer, dl] = a > b ? [a, b] : [b, a];
    return zPunktu(naPuwg(dl, szer), `punkt ${szer}, ${dl}`);
  }

  const jakObreb = async (): Promise<Trafienie | null> => {
    if (!/^\D.*\s\d+(\/\d+)?$/.test(q) || q.includes(',')) return null;
    const r = await sprobuj(dzialkiPoNazwie(q));
    if (!r.ok || !r.dane.length) return null;
    return r.dane.length === 1
      ? { idy: [(r.dane[0] as DzialkaEwid).id], opis: `obręb i numer „${q}”` }
      : { kandydaci: r.dane.slice(0, 12), opis: `„${q}” pasuje do ${r.dane.length} działek w różnych gminach` };
  };
  const ulica = /,|\b(ul|al|pl|os)\.? /i.test(q);
  if (!ulica) {
    const o = await jakObreb();
    if (o) return o;
  }
  const adresy = await znajdzAdres(q.replace(/\bul\.? /i, ''));
  const naj = adresy[0];
  if (naj) return zPunktu(naj.punkt, `adres ${naj.opis}`);
  const o = ulica ? await jakObreb() : null;
  if (o) return o;
  throw new BladZrodla(
    'Wyszukiwanie',
    `nie znaleziono „${q}”. Podaj identyfikator działki (np. 141201_1.0001.6509), obręb z numerem albo adres z numerem domu`,
    404,
  );
}

async function zPunktu(p: { x: number; y: number }, opis: string): Promise<Trafienie> {
  if (!wPolsce(p)) throw new BladZrodla('Wyszukiwanie', 'punkt leży poza Polską', 400);
  const d = await dzialkaWPunkcie(p);
  if (!d) throw new BladZrodla('Wyszukiwanie', `w tym miejscu nie ma działki w danych (${opis})`, 404);
  return { idy: [d.id], opis };
}

const tereny = new Pamiec<Promise<Teren>>(60);

export function wczytaj(idy: string[]): Promise<Teren> {
  if (idy.length > 12) throw new BladZrodla('Działka', 'można połączyć najwyżej 12 działek', 400);
  const klucz = [...idy].sort().join('+');
  const jest = tereny.get(klucz);
  if (jest) return jest;
  const p = wczytajTeren(idy);
  tereny.set(klucz, p);
  p.catch(() => tereny.delete(klucz));
  return p;
}

const srodekPuwg = (d: Dzialka) => doPuwg(d, punktWewnetrzny(d.obrys));

async function wczytajTeren(idy: string[]): Promise<Teren> {
  const ewid = await Promise.all(idy.map(dzialkaPoId));
  const dzialka = dzialkaZObrysow(ewid.flatMap((e) => e.obrysy));
  const { dlugosc, szerokosc } = zPuwg92(srodekPuwg(dzialka));
  const [ew, osm] = await Promise.all([
    Promise.all(ewid.map((e) => sprobuj(ewidencjaWPunkcie(srodekPuwg(dzialkaZObrysow(e.obrysy)))))),
    sprobuj(pobierzOtoczenie(dzialka)),
  ]);
  const uwagi: string[] = [];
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
  uwagi.push(...s.uwagi);
  if (dzialka.obrys.length > 1)
    uwagi.push('Wskazane działki nie stykają się ze sobą albo mają enklawę w środku; policzono je razem.');

  const znane = ew.flatMap((e) => (e.ok && e.dane ? [e.dane] : []));
  const ewidencja: Ewidencja | null = znane.length
    ? {
        id: idy.join(', '),
        powierzchnia:
          znane.length === idy.length && znane.every((e) => e.powierzchnia)
            ? znane.reduce((a, e) => a + (e.powierzchnia ?? 0), 0)
            : undefined,
        wlasnosc: [...new Set(znane.map((e) => e.wlasnosc).filter(Boolean))].join('; ') || undefined,
        uzytki: [...new Set(znane.flatMap((e) => e.uzytki))],
      }
    : null;
  if (
    ewidencja?.powierzchnia &&
    Math.abs(ewidencja.powierzchnia - dzialka.powierzchnia) > Math.max(20, dzialka.powierzchnia * 0.02)
  )
    uwagi.push(
      `Powierzchnia z ewidencji (${ewidencja.powierzchnia} m²) różni się od geometrii (${Math.round(dzialka.powierzchnia)} m²). Wiążący jest wypis z rejestru gruntów.`,
    );
  return {
    ewid,
    dzialka,
    ksztalt: ksztalt(dzialka.obrys),
    dlugosc,
    szerokosc,
    ewidencja,
    osm: otoczenie,
    dzialkiDrogowe: s.dzialkiDrogowe,
    miasto: /^\d{6}_[1489]\./.test(idy[0] ?? ''),
    uwagi,
  };
}

export const plan = (t: Teren): Promise<StanPlanistyczny> => stanPlanistyczny(t.dzialka);

export const zagrozenia = (t: Teren, p: StanPlanistyczny | null, zakres?: Kategoria[]): Promise<Zagrozenie[]> =>
  sprawdzZagrozenia(
    {
      dzialka: t.dzialka,
      ewidencja: t.ewidencja,
      osm: t.osm,
      mpzp: p?.mpzp.jest ?? null,
      ouz: !!p?.pog?.ouz,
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
}

const analizy = new Pamiec<Analiza>(80);
export const analiza = (id: string): Analiza | undefined => analizy.get(id.toLowerCase());

const MAKS_POWIERZCHNIA = 80_000;

/** Liczy chłonność i zapamiętuje wynik pod krótkim identyfikatorem, żeby raport nie musiał powtarzać danych. */
export function policz(t: Teren, p: ParametryChlonnosci, zrodloLimitow?: string): Analiza {
  if (t.dzialka.powierzchnia > MAKS_POWIERZCHNIA)
    throw new BladZrodla('Chłonność', 'teren ma ponad 8 ha. Podziel go na etapy i policz każdy osobno', 400);
  const id = createHash('sha1')
    .update(JSON.stringify([t.ewid.map((e) => e.id).sort(), p]))
    .digest('hex')
    .slice(0, 6);
  const jest = analizy.get(id);
  if (jest) return jest;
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
  const z: ZapytanieChlonnosci = {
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
  };
  return analizy.set(id, { id, teren: t, parametry: p, wynik: policzChlonnosc(z), zrodloLimitow });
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
