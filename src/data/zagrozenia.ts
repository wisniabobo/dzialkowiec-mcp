import { ocenIstniejace } from '../engine/istniejace.js';
import type { Dzialka } from '../geo/dzialka.js';
import { type Obszar, type Punkt, ramkaObszaru } from '../geo/geometria.js';
import { przepis } from '../law/zrodla.js';
import { type NaMapie, naBdot, type WarstwaBdot, ZRODLO_BDOT } from './bdot.js';
import { type Ewidencja, rozlozUzytek, UZYTKI } from './egib.js';
import { adres, GODZINA, json, sprobuj } from './http.js';
import { atrybutyGeoserver, zapytajPunkt } from './ogc.js';
import type { OtoczenieOsm } from './osm.js';
import { punktyKontrolne } from './plany.js';
import { niePusty, sonduj } from './sondy.js';
import { uksztaltowanie } from './teren.js';

/** stop = może uniemożliwić budowę; uwaga = ogranicza lub kosztuje; ok = sprawdzone, czysto. */
export type Poziom = 'stop' | 'uwaga' | 'ok' | 'brak danych';

export const KATEGORIE = {
  powodz: 'Powódź',
  podtopienia: 'Podtopienia',
  osuwiska: 'Osuwiska',
  gornictwo: 'Górnictwo',
  przyroda: 'Ochrona przyrody',
  zabytki: 'Zabytki',
  grunty: 'Grunty rolne i leśne',
  uzbrojenie: 'Sieci na działce',
  media: 'Media w pobliżu',
  energetyka: 'Linie energetyczne',
  halas: 'Hałas: drogi i kolej',
  cmentarz: 'Cmentarz',
  las: 'Las i odległość pożarowa',
  woda: 'Woda na działce',
  spadek: 'Ukształtowanie terenu',
  rozbiorka: 'Istniejąca zabudowa',
} as const;
export type Kategoria = keyof typeof KATEGORIE;

export interface Zagrozenie {
  id: Kategoria;
  nazwa: string;
  poziom: Poziom;
  /** Co stwierdzono. */
  fakt: string;
  /** Co z tego wynika dla inwestycji. */
  skutek?: string;
  /** Co zrobić przed zakupem. */
  zrob?: string;
  zrodlo: string;
}

/** Tego nie da się sprawdzić automatycznie. Lista trafia do wyniku, żeby cisza nie wyglądała jak „wszystko w porządku”. */
export const POZA_ZASIEGIEM = [
  'księga wieczysta: własność, hipoteki, służebności, roszczenia (dział III i IV)',
  'zanieczyszczenie gruntu i dawne wysypiska',
  'nośność gruntu i poziom wody gruntowej (potrzebne badania geotechniczne)',
  'warunki przyłączenia i wolne moce sieci u gestorów',
  'planowane drogi i wywłaszczenia (ZRID) oraz obszary ograniczonego użytkowania lotnisk',
  'strefy ochronne ujęć wody ustanowione aktami miejscowymi',
];

export interface DaneWejsciowe {
  dzialka: Dzialka;
  ewidencja: Ewidencja | null;
  osm: OtoczenieOsm | null;
  /** Wpływa tylko na ocenę gruntów rolnych, więc reszta sprawdzeń nie czeka na odpowiedź urzędów. */
  planowanie: Promise<{
    /** Czy obowiązuje plan miejscowy. */
    mpzp: boolean | null;
    /** Czy działka leży w obszarze uzupełnienia zabudowy. */
    ouz: boolean;
  }>;
  /** Czy to miasto: w granicach miast grunty rolne nie wymagają zgody na odrolnienie. */
  miasto: boolean;
}

const PGI = 'https://cbdgmapa.pgi.gov.pl/arcgis/rest/services';
const KIUT = 'https://integracja.gugik.gov.pl/cgi-bin/KrajowaIntegracjaUzbrojeniaTerenu';
const m = (v: number) => `${Math.round(v)} m`;
type Wynik = Omit<Zagrozenie, 'id' | 'nazwa'>;
type Sprawdzenie = (w: DaneWejsciowe) => Promise<Wynik>;

interface OdpowiedzArcgis {
  results?: { layerId: number; layerName: string; attributes: Record<string, string> }[];
  features?: { attributes: Record<string, unknown> }[];
}

const wPuwg = (d: Dzialka): Obszar =>
  d.obrys.map((r) => r.map((p) => ({ x: p.x + d.poczatek.x, y: p.y + d.poczatek.y })));

/** Obiekty z mapy PIG w promieniu `tolerancja` metrów od obrysu działki. */
async function identyfikuj(usluga: string, warstwy: string, d: Dzialka, tolerancja: number) {
  const o = wPuwg(d);
  const b = ramkaObszaru(o);
  const pol = Math.max(300, (b.maxX - b.minX) / 2 + tolerancja * 2, (b.maxY - b.minY) / 2 + tolerancja * 2);
  const s = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const px = Math.min(2000, Math.round(pol * 2));
  const wynik = await json<OdpowiedzArcgis>(
    adres(`${PGI}/${usluga}/MapServer/identify`, {
      f: 'json',
      geometry: JSON.stringify({
        rings: o.map((r) => [...r, r[0]].map((p) => [zaokr1((p as Punkt).x), zaokr1((p as Punkt).y)])),
      }),
      geometryType: 'esriGeometryPolygon',
      sr: 2180,
      layers: `all:${warstwy}`,
      tolerance: Math.round((tolerancja * px) / (2 * pol)),
      mapExtent: [s.x - pol, s.y - pol, s.x + pol, s.y + pol].map(zaokr1).join(','),
      imageDisplay: `${px},${px},96`,
      returnGeometry: 'false',
    }),
    { zrodlo: 'Państwowy Instytut Geologiczny', waznosc: 24 * GODZINA },
  );
  return wynik.results ?? [];
}
const zaokr1 = (v: number) => Math.round(v * 10) / 10;

/** Druga, urzędowa mapa obok OpenStreetMap. `undefined`, gdy nie odpowiedziała: to co innego niż „nic tu nie ma”. */
const zUrzedu = async (d: Dzialka, co: WarstwaBdot): Promise<NaMapie | undefined> => {
  const r = await sprobuj(naBdot(d, co));
  return r.ok ? r.dane : undefined;
};
const MILCZY = 'mapy nie odpowiedziały';

const SPRAWDZENIA: Record<Kategoria, Sprawdzenie> = {
  async powodz({ dzialka: d }) {
    const zrodlo = 'Mapy zagrożenia powodziowego (Wody Polskie)';
    const baza = 'https://wody.isok.gov.pl/wss/INSPIRE/INSPIRE_NZ_HY_MZPMRP_WMS';
    const warstwy = 'NZ.Fluvial,NZ.SeaWater,NZ.ArtificialWaterBearingInfrastructure';
    const b = ramkaObszaru(wPuwg(d));
    const s = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    const obok: Punkt[] = [
      { x: b.minX - 50, y: s.y },
      { x: b.maxX + 50, y: s.y },
      { x: s.x, y: b.minY - 50 },
      { x: s.x, y: b.maxY + 50 },
    ];
    const pytaj = async (p: Punkt) =>
      atrybutyGeoserver(
        await zapytajPunkt(baza, warstwy, p, 'text/plain', { zrodlo, waznosc: 24 * GODZINA, limitCzasu: 14_000 }),
      ).map((o) => o.pola.loo_qualitativelikelihood || o.warstwa);
    const [wSrodku, wokol] = await Promise.all([
      Promise.all(punktyKontrolne(d).map(pytaj)),
      sprobuj(Promise.all(obok.map(pytaj))),
    ]);
    const scenariusze = [...new Set(wSrodku.flat())];
    const szczegolne = scenariusze.filter((x) => /\b(10|1) ?%/.test(x) && !/0,2/.test(x));
    if (szczegolne.length)
      return {
        poziom: 'stop',
        fakt: `obszar szczególnego zagrożenia powodzią: ${szczegolne.map(krotkiScenariusz).join(', ')}`,
        skutek: `zabudowa wymaga uzgodnienia z Wodami Polskimi, które mogą odmówić (${przepis('WODNE', 'art. 16 pkt 34 i art. 166 ust. 2')})`,
        zrob: 'zapytaj Wody Polskie o rzędną wody i możliwość zabudowy, zanim wpłacisz zadatek',
        zrodlo,
      };
    if (scenariusze.length)
      return {
        poziom: 'uwaga',
        fakt: `zagrożenie o niskim prawdopodobieństwie: ${scenariusze.map(krotkiScenariusz).join(', ')}`,
        skutek: 'budowa jest możliwa, ale ryzykowne są piwnica i garaż podziemny; ubezpieczenie może być droższe',
        zrob: 'sprawdź rzędną wody na Hydroportalu i porównaj z wysokością terenu',
        zrodlo,
      };
    if (wokol.ok && wokol.dane.some((x) => x.length))
      return {
        poziom: 'uwaga',
        fakt: 'działka poza strefą, ale strefa zalewowa zaczyna się do ok. 50 m od granicy',
        zrob: 'sprawdź dokładny przebieg na Hydroportalu',
        zrodlo,
      };
    return { poziom: 'ok', fakt: 'działka i jej otoczenie do 50 m poza strefami zalewowymi', zrodlo };
  },

  async podtopienia({ dzialka: d }) {
    const zrodlo = 'Państwowy Instytut Geologiczny';
    const r = await identyfikuj('hydrogeologia/podtopienia', '0', d, 0);
    return r.length
      ? {
          poziom: 'uwaga',
          fakt: 'obszar zagrożony podtopieniami od wód gruntowych (dolina rzeczna)',
          skutek: 'garaż podziemny i piwnica wymagają szczelnej płyty i odwodnienia wykopu, co podnosi koszt',
          zrob: 'zleć odwiert i pomiar poziomu wody przed zakupem',
          zrodlo,
        }
      : { poziom: 'ok', fakt: 'poza obszarami zagrożonymi podtopieniami', zrodlo };
  },

  async osuwiska({ dzialka: d }) {
    const zrodlo = 'SOPO (Państwowy Instytut Geologiczny)';
    const [na, blisko] = await Promise.all([
      identyfikuj('geozagrozenia/sopo_obszary', '12,14', d, 0),
      identyfikuj('geozagrozenia/sopo_obszary', '12,14', d, 50),
    ]);
    const osuwisko = na.find((r) => r.layerId === 14);
    if (osuwisko)
      return {
        poziom: 'stop',
        fakt: `działka leży na osuwisku nr ${osuwisko.attributes['Numer identyfikacyjny'] ?? '?'}: ${osuwisko.attributes['Stopień aktywności'] ?? 'aktywność nieznana'}`,
        skutek:
          'plany i decyzje WZ zwykle zakazują zabudowy na aktywnych osuwiskach; na nieaktywnych wymagają dokumentacji geologiczno-inżynierskiej',
        zrob: 'poproś geologa o opinię i zamów kartę osuwiska w starostwie',
        zrodlo,
      };
    if (na.length)
      return {
        poziom: 'uwaga',
        fakt: 'teren zagrożony ruchami masowymi',
        skutek: 'konieczne badania stateczności zbocza',
        zrob: 'zleć opinię geotechniczną przed zakupem',
        zrodlo,
      };
    if (blisko.length)
      return {
        poziom: 'uwaga',
        fakt: 'osuwisko lub teren zagrożony do 50 m od działki',
        zrob: 'sprawdź stateczność zbocza',
        zrodlo,
      };
    return { poziom: 'ok', fakt: 'brak udokumentowanych osuwisk do 50 m', zrodlo };
  },

  async gornictwo({ dzialka: d }) {
    const zrodlo = 'MIDAS (Państwowy Instytut Geologiczny)';
    const r = await identyfikuj('midas', '0,1,2', d, 0);
    const teren = r.find((x) => x.layerId === 2) ?? r.find((x) => x.layerId === 1);
    const nazwa = (a: Record<string, string>) =>
      Object.entries(a)
        .find(([k]) => /nazwa/i.test(k))?.[1]
        ?.trim() ?? '';
    if (teren)
      return {
        poziom: 'uwaga',
        fakt: `${teren.layerId === 2 ? 'teren' : 'obszar'} górniczy ${nazwa(teren.attributes)}`.trim(),
        skutek:
          'możliwe wstrząsy i osiadanie; projekt musi uwzględniać kategorię terenu górniczego i zabezpieczenia konstrukcji',
        zrob: 'poproś o informację o warunkach geologiczno-górniczych w okręgowym urzędzie górniczym',
        zrodlo,
      };
    if (r.length)
      return {
        poziom: 'uwaga',
        fakt: `udokumentowane złoże ${nazwa(r[0]?.attributes ?? {})}`.trim(),
        skutek: 'gmina może ograniczyć zabudowę, żeby chronić złoże',
        zrob: 'sprawdź zapisy planu o ochronie złóż',
        zrodlo,
      };
    return { poziom: 'ok', fakt: 'poza terenami górniczymi i złożami', zrodlo };
  },

  async przyroda({ dzialka: d }) {
    const zrodlo = 'Generalna Dyrekcja Ochrony Środowiska';
    const formy: Record<string, [string, Poziom]> = {
      ParkiNarodowe: ['park narodowy', 'stop'],
      Rezerwaty: ['rezerwat przyrody', 'stop'],
      ParkiKrajobrazowe: ['park krajobrazowy', 'uwaga'],
      ObszaryChronionegoKrajobrazu: ['obszar chronionego krajobrazu', 'uwaga'],
      ObszarySpecjalnejOchrony: ['Natura 2000 (ptaki)', 'uwaga'],
      SpecjalneObszaryOchrony: ['Natura 2000 (siedliska)', 'uwaga'],
      UzytkiEkologiczne: ['użytek ekologiczny', 'stop'],
      ZespolyPrzyrodniczoKrajobrazowe: ['zespół przyrodniczo-krajobrazowy', 'uwaga'],
      PomnikiPrzyrody: ['pomnik przyrody', 'uwaga'],
    };
    const warstwy = Object.keys(formy)
      .map((k) => `GDOS:${k}`)
      .join(',');
    const odp = await Promise.all(
      punktyKontrolne(d).map((p) =>
        zapytajPunkt('https://sdi.gdos.gov.pl/wms', warstwy, p, 'text/plain', { zrodlo, waznosc: 24 * GODZINA }),
      ),
    );
    const znalezione = new Map<string, Poziom>();
    // GDOŚ kończy blok inaczej niż Wody Polskie, więc czytamy pary warstwa–nazwa wprost.
    for (const t of odp) {
      let forma: [string, Poziom] | undefined;
      for (const l of t.split(/\r?\n/)) {
        const w = l.match(/^Results for FeatureType '(?:.*:)?([^:']+)'/)?.[1];
        if (w) forma = formy[w];
        const n = l.match(/^nazwa = (.+)$/)?.[1];
        if (forma && n) znalezione.set(`${forma[0]} ${n.trim() === 'null' ? '' : n.trim()}`.trim(), forma[1]);
      }
    }
    if (!znalezione.size) return { poziom: 'ok', fakt: 'poza formami ochrony przyrody', zrodlo };
    const stop = [...znalezione.values()].includes('stop');
    return {
      poziom: stop ? 'stop' : 'uwaga',
      fakt: [...znalezione.keys()].join('; '),
      skutek: stop
        ? 'zabudowa jest zakazana albo możliwa tylko wyjątkowo'
        : `mogą obowiązywać zakazy z uchwały o ochronie, a decyzja środowiskowa jest potrzebna już od 0,5 ha przekształcanego terenu bez planu i od 2 ha z planem (${przepis('OOS', '§ 3 ust. 1 pkt 55')})`,
      zrob: 'przeczytaj uchwałę lub rozporządzenie ustanawiające tę formę ochrony i zapytaj regionalną dyrekcję ochrony środowiska',
      zrodlo,
    };
  },

  async zabytki({ dzialka: d }) {
    const zrodlo = 'Rejestr zabytków (Narodowy Instytut Dziedzictwa)';
    const s = await sonduj(
      'https://usluga.zabytek.gov.pl/INSPIRE_IMD/service.svc/get',
      'Immovable_Monuments',
      d,
      50,
      zrodlo,
      niePusty,
    );
    if (s.odleglosc === 0)
      return {
        poziom: 'stop',
        fakt: 'na działce jest zabytek z rejestru albo działka leży w zabytkowym układzie lub parku',
        skutek: `roboty wymagają pozwolenia konserwatora zabytków, a konserwator decyduje o gabarytach (${przepis('PB', 'art. 39')})`,
        zrob: 'poproś wojewódzkiego konserwatora o zalecenia przed zakupem',
        zrodlo,
      };
    if (s.odleglosc !== null)
      return {
        poziom: 'uwaga',
        fakt: `zabytek z rejestru ok. ${m(s.odleglosc)} od granicy`,
        skutek: 'konserwator może opiniować wysokość i wygląd',
        zrob: 'sprawdź też gminną ewidencję zabytków i zapisy planu',
        zrodlo,
      };
    return { poziom: 'ok', fakt: 'brak zabytków z rejestru do 50 m (gminnej ewidencji nie obejmuje)', zrodlo };
  },

  async grunty({ dzialka: d, ewidencja, planowanie, miasto }) {
    const { mpzp, ouz } = await planowanie;
    const zrodlo = 'Ewidencja gruntów (GUGiK)';
    if (!ewidencja?.uzytki.length)
      return {
        poziom: 'brak danych',
        fakt: 'powiat nie publikuje użytków gruntowych',
        zrob: 'poproś sprzedającego o wypis z rejestru gruntów',
        zrodlo,
      };
    const u = ewidencja.uzytki.map((x) => ({ ...rozlozUzytek(x), znak: x }));
    const opis = u.map((x) => `${x.znak} (${UZYTKI[x.uzytek] ?? 'inne'})`).join(', ');
    const rolne = u.filter((x) => ['R', 'Ł', 'Ps', 'S', 'Br', 'Lzr', 'Wsr', 'W'].includes(x.uzytek));
    if (u.some((x) => x.uzytek === 'Ls'))
      return {
        poziom: 'stop',
        fakt: opis,
        skutek: `zmiana lasu na cele budowlane wymaga zgody i jest możliwa tylko w planie miejscowym (${przepis('GRUNTY', 'art. 7')})`,
        zrob: 'sprawdź, czy plan miejscowy przeznacza ten teren pod zabudowę',
        zrodlo,
      };
    const chronione = rolne.filter((x) => /^I{1,3}[ab]?$/.test(x.klasa ?? ''));
    const duza = d.powierzchnia >= 3000;
    const zakup =
      rolne.length && duza && mpzp !== true
        ? `Zakup gruntu rolnego od 0,3 ha podlega ustawie o kształtowaniu ustroju rolnego${d.powierzchnia >= 10_000 ? ': od 1 ha kupi go tylko rolnik indywidualny albo za zgodą KOWR' : ' (m.in. prawo pierwokupu KOWR)'}.`
        : '';
    if (chronione.length && !miasto && mpzp !== true && !ouz)
      return {
        poziom: 'stop',
        fakt: opis,
        skutek:
          `grunty klas I–III poza miastem wymagają zgody ministra na odrolnienie w planie miejscowym; WZ tu nie wystarczy (${przepis('UPZP', 'art. 61 ust. 1 pkt 4')}). ${zakup}`.trim(),
        zrob: 'bez planu miejscowego nie licz na szybką budowę',
        zrodlo,
      };
    if (rolne.length)
      return {
        poziom: 'uwaga',
        fakt: opis,
        skutek:
          `przed budową trzeba wyłączyć grunt z produkcji rolnej${chronione.length ? ', co przy tej klasie kosztuje' : ''}. ${zakup}`.trim(),
        zrob: 'zapytaj w starostwie o decyzję o wyłączeniu i opłaty',
        zrodlo,
      };
    return { poziom: 'ok', fakt: opis, zrodlo };
  },

  async uzbrojenie({ dzialka: d }) {
    const zrodlo = 'Uzbrojenie terenu KIUT (GUGiK)';
    const sieci = await siecWokol(d, zrodlo);
    const naDzialce = sieci.filter((s) => s.odleglosc === 0);
    if (!naDzialce.length) return { poziom: 'ok', fakt: 'na mapie nie widać sieci przecinających działkę', zrodlo };
    const powazne = naDzialce.filter((s) => ['gazociąg', 'ciepłociąg', 'sieć elektroenergetyczna'].includes(s.nazwa));
    return {
      poziom: 'uwaga',
      fakt: `przez działkę przebiega: ${naDzialce.map((s) => s.nazwa).join(', ')}`,
      skutek: `nad sieciami nie wolno budować; trzeba zachować odległości albo je przełożyć na koszt inwestora${powazne.length ? ', a przy gazie i energii obowiązują strefy kontrolowane' : ''}`,
      zrob: 'obejrzyj mapę zasadniczą i zapytaj gestorów o przełożenie; część linii to mogą być przyłącza do rozbiórki',
      zrodlo,
    };
  },

  async media({ dzialka: d }) {
    const zrodlo = 'Uzbrojenie terenu KIUT (GUGiK)';
    const sieci = await siecWokol(d, zrodlo);
    const opis = sieci.map(
      (s) =>
        `${s.nazwa}: ${s.odleglosc === null ? `brak do ${ZASIEG_SIECI} m` : s.odleglosc === 0 ? 'na działce' : m(Math.max(1, s.odleglosc))}`,
    );
    const kluczowe = sieci.filter((s) => ['wodociąg', 'kanalizacja'].includes(s.nazwa));
    const brak = kluczowe.filter((s) => s.odleglosc === null).map((s) => s.nazwa);
    return {
      poziom: brak.length ? 'uwaga' : 'ok',
      fakt: opis.join('; '),
      skutek: brak.length
        ? `brak w pobliżu: ${brak.join(' i ')}; budowa sieci może kosztować i trwać dłużej niż sam budynek`
        : undefined,
      zrob: 'wystąp do gestorów o warunki przyłączenia; bliskość sieci nie oznacza wolnej mocy',
      zrodlo,
    };
  },

  async energetyka({ dzialka: d, osm }) {
    // Zawsze dwie mapy: w OpenStreetMap często brakuje linii średniego napięcia.
    const urzad = await zUrzedu(d, 'energetyka');
    const zrodlo = [osm?.blisko && 'OpenStreetMap', urzad && ZRODLO_BDOT].filter(Boolean).join(', ') || ZRODLO_BDOT;
    if (!osm?.blisko && !urzad) return { poziom: 'brak danych', fakt: MILCZY, zrodlo };
    const l = osm?.linie.find((x) => x.rodzaj === 'linia energetyczna');
    const zMapy = urzad?.odleglosc ?? null;
    if (!l && zMapy === null) return { poziom: 'ok', fakt: 'brak linii napowietrznych do 150 m', zrodlo };
    const odl = Math.min(l?.odleglosc ?? Infinity, zMapy ?? Infinity);
    const nazwa = l && l.odleglosc <= odl + 10 ? l.nazwa : 'linia elektroenergetyczna średniego lub wyższego napięcia';
    return {
      poziom: odl < 1 ? 'stop' : odl < 40 ? 'uwaga' : 'ok',
      fakt: `${nazwa} ${odl < 1 ? 'nad działką' : `${m(odl)} od granicy`}`,
      skutek:
        odl < 40 ? 'pas technologiczny linii wyklucza lub ogranicza zabudowę (szerokość ustala operator)' : undefined,
      zrob: odl < 40 ? 'zapytaj operatora o szerokość pasa i możliwość skablowania' : undefined,
      zrodlo,
    };
  },

  async halas({ dzialka: d, osm }) {
    const zOsm = !!osm?.daleko;
    const [torU, drogaU] = zOsm ? [] : await Promise.all([zUrzedu(d, 'kolej'), zUrzedu(d, 'droga')]);
    const zrodlo = zOsm ? 'OpenStreetMap' : ZRODLO_BDOT;
    if (!zOsm && !torU && !drogaU) return { poziom: 'brak danych', fakt: MILCZY, zrodlo };
    const zMapy = (x: NaMapie | undefined, nazwa: string) =>
      x && x.odleglosc !== null ? { odleglosc: x.odleglosc, nazwa } : undefined;
    const kolej = osm?.linie.find((l) => l.rodzaj === 'kolej') ?? zMapy(torU, 'linia kolejowa');
    const droga =
      osm?.linie.find((l) => l.rodzaj === 'droga ruchliwa') ??
      zMapy(drogaU, 'droga główna, ekspresowa albo autostrada');
    const fakty = [
      kolej && `linia kolejowa ${m(kolej.odleglosc)}`,
      droga && `${droga.nazwa} ${m(droga.odleglosc)}`,
    ].filter(Boolean);
    if (kolej && kolej.odleglosc < 20)
      return {
        poziom: 'stop',
        fakt: fakty.join('; '),
        skutek: `budynek musi stać co najmniej 10 m od obszaru kolejowego i 20 m od osi skrajnego toru, a mieszkalny dalej ze względu na hałas (${przepis('KOLEJ', 'art. 53')})`,
        zrob: 'zmierz odległość od osi toru na mapie do celów projektowych',
        zrodlo,
      };
    if ((kolej && kolej.odleglosc < 150) || (droga && droga.odleglosc < 80))
      return {
        poziom: 'uwaga',
        fakt: fakty.join('; '),
        skutek: 'hałas: lepsze okna, wentylacja mechaniczna i sypialnie od cichej strony, czasem ekran',
        zrob: 'obejrzyj strategiczną mapę hałasu i zajrzyj na miejsce wieczorem',
        zrodlo,
      };
    return { poziom: 'ok', fakt: fakty.length ? fakty.join('; ') : 'brak kolei i głównych dróg do 300 m', zrodlo };
  },

  async cmentarz({ dzialka: d, osm }) {
    // Pomyłka kosztuje tu cały budynek, więc przy ciszy w OpenStreetMap pytamy jeszcze mapę urzędową.
    const zOsm = osm?.obszary.find((o) => o.rodzaj === 'cmentarz')?.odleglosc;
    const urzad = zOsm === undefined ? await zUrzedu(d, 'cmentarz') : undefined;
    const zrodlo = [osm?.daleko && 'OpenStreetMap', urzad && ZRODLO_BDOT].filter(Boolean).join(', ') || ZRODLO_BDOT;
    if (!osm?.daleko && !urzad) return { poziom: 'brak danych', fakt: MILCZY, zrodlo };
    const odl = zOsm ?? urzad?.odleglosc ?? null;
    if (odl === null) return { poziom: 'ok', fakt: 'brak cmentarza do 200 m', zrodlo };
    const p = przepis('CMENTARZE', '§ 3');
    const fakt = odl < 1 ? 'cmentarz na działce albo tuż przy niej' : `cmentarz ${m(odl)} od działki`;
    if (odl < 50)
      return {
        poziom: 'stop',
        fakt,
        skutek: `mieszkania nie mogą stać bliżej niż 50 m od cmentarza (${p})`,
        zrob: 'sprawdź, jaka część działki leży poza strefą 50 m',
        zrodlo,
      };
    if (odl < 150)
      return {
        poziom: 'uwaga',
        fakt,
        skutek: `w pasie 50–150 m mieszkania są dopuszczalne tylko wtedy, gdy teren ma wodociąg i wszystkie budynki z niego korzystają (${p})`,
        zrob: 'potwierdź przyłącze wodociągowe',
        zrodlo,
      };
    return { poziom: 'ok', fakt: `cmentarz ${m(odl)}, poza strefą 150 m`, zrodlo };
  },

  async las({ dzialka: d, osm }) {
    const zEwidencji = d.boki.filter((b) => b.sasiedztwo === 'las').map((b) => b.id);
    const zOsm = osm?.obszary.find((o) => o.rodzaj === 'las')?.odleglosc;
    const urzad = zEwidencji.length || osm?.blisko ? undefined : await zUrzedu(d, 'las');
    const zrodlo = zEwidencji.length ? 'Ewidencja gruntów (GUGiK)' : osm?.blisko ? 'OpenStreetMap' : ZRODLO_BDOT;
    const odl = zOsm ?? urzad?.odleglosc ?? null;
    if (zEwidencji.length || (odl !== null && odl < 12))
      return {
        poziom: 'uwaga',
        fakt: zEwidencji.length
          ? `las graniczy z bokiem ${zEwidencji.join(', ')}`
          : `las${urzad ? ' albo zadrzewienie' : ''} ${m(odl ?? 0)} od działki`,
        skutek: `budynek musi stać zwykle 12 m od granicy lasu większego niż 0,5 ha (${przepis('WT', '§ 283 ust. 8')})`,
        zrob: 'sprawdź na mapie ewidencyjnej, gdzie kończy się użytek Ls',
        zrodlo,
      };
    if (!osm?.blisko && !urzad) return { poziom: 'brak danych', fakt: MILCZY, zrodlo };
    return { poziom: 'ok', fakt: 'brak lasu w odległości, która ogranicza zabudowę', zrodlo };
  },

  async woda({ dzialka: d }) {
    const w = await zUrzedu(d, 'woda');
    const zrodlo = ZRODLO_BDOT;
    if (!w) return { poziom: 'brak danych', fakt: MILCZY, zrodlo };
    const procent = Math.round(w.udzial * 100);
    if (procent >= 2)
      return {
        poziom: procent >= 20 ? 'stop' : 'uwaga',
        fakt: `staw, rzeka albo rów zajmuje ok. ${procent}% działki`,
        skutek: `na wodzie nie postawisz budynku, a zasypanie stawu lub przełożenie rowu wymaga pozwolenia wodnoprawnego albo zgłoszenia (${przepis('WODNE', 'art. 389 i 394')})`,
        zrob: 'sprawdź użytki Wp, Ws i W w wypisie z rejestru gruntów i zapytaj w Wodach Polskich',
        zrodlo,
      };
    if (w.odleglosc !== null && w.odleglosc < 10)
      return {
        poziom: 'uwaga',
        fakt: `woda ${w.odleglosc < 1 ? 'na granicy działki' : `${m(w.odleglosc)} od granicy`}`,
        skutek: `przy wodach publicznych trzeba zostawić przejście 1,5 m od brzegu (${przepis('WODNE', 'art. 232')}), a grunt bywa mokry`,
        zrob: 'zamów badania gruntu i sprawdź, czyja jest woda',
        zrodlo,
      };
    return { poziom: 'ok', fakt: 'na działce i do 10 m od niej nie ma wody', zrodlo };
  },

  async spadek({ dzialka: d }) {
    const zrodlo = 'Numeryczny model terenu (GUGiK)';
    const t = await uksztaltowanie(d);
    if (!t) return { poziom: 'brak danych', fakt: 'działka zbyt mała na pomiar', zrodlo };
    const rz = (v: number) => v.toLocaleString('pl-PL', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
    const fakt = `rzędne ${rz(t.min)}–${rz(t.max)} m n.p.m., różnica ${rz(t.max - t.min)} m, spadek ok. ${rz(t.spadek)}%`;
    if (t.spadek > 15)
      return {
        poziom: 'uwaga',
        fakt,
        skutek: 'duży spadek: mury oporowe, droższe fundamenty, ograniczony dojazd',
        zrob: 'zamów mapę do celów projektowych i opinię geotechniczną',
        zrodlo,
      };
    if (t.spadek > 7)
      return {
        poziom: 'uwaga',
        fakt,
        skutek: 'wyraźny spadek wpływa na rampę garażu, odwodnienie i dostępność',
        zrodlo,
      };
    return { poziom: 'ok', fakt, zrodlo };
  },

  async rozbiorka({ osm, dzialka }) {
    const zrodlo = 'Ewidencja budynków i BDOT10k (GUGiK), OpenStreetMap';
    if (!osm) return { poziom: 'brak danych', fakt: 'mapa nie odpowiedziała', zrodlo };
    const s = ocenIstniejace(osm.naDzialce, dzialka);
    if (!s) return { poziom: 'ok', fakt: 'w ewidencji i na mapie nie widać budynków na działce', zrodlo };
    const zabytek = s.budynki.some((b) => b.zabytek);
    const opisy = s.budynki.slice(0, 4).map((b) => `${b.opis} ${Math.round(b.zabudowa)} m²`);
    return {
      poziom: 'uwaga',
      fakt: `na działce stoi: ${opisy.join(', ')}${s.budynki.length > 4 ? ` i ${s.budynki.length - 4} innych` : ''}`,
      skutek: zabytek
        ? 'jeden z budynków jest oznaczony na mapie topograficznej jako zabytek: rozbiórka i przebudowa wymagają zgody konserwatora'
        : 'budynek trzeba rozebrać albo wliczyć w limity planu; rozbiórka kosztuje, a lokatorów i współwłaścicieli nie da się pominąć',
      zrob: 'sprawdź w księdze wieczystej, czyj jest budynek, w gminie, czy nie jest w ewidencji zabytków, i na miejscu, czy ktoś w nim mieszka',
      zrodlo,
    };
  },
};

const krotkiScenariusz = (s: string) => {
  const raz = s.match(/raz na (\d+) lat/)?.[1];
  return raz ? `raz na ${raz} lat` : s.replace(/^scenariusz /, '');
};

const ZASIEG_SIECI = 80;
const SIECI: [string, string][] = [
  ['przewod_wodociagowy', 'wodociąg'],
  ['przewod_kanalizacyjny', 'kanalizacja'],
  ['przewod_gazowy', 'gazociąg'],
  ['przewod_elektroenergetyczny', 'sieć elektroenergetyczna'],
  ['przewod_cieplowniczy', 'ciepłociąg'],
];
async function siecWokol(d: Dzialka, zrodlo: string): Promise<{ nazwa: string; odleglosc: number | null }[]> {
  return Promise.all(
    SIECI.map(async ([warstwa, nazwa]) => ({
      nazwa,
      odleglosc: (await sonduj(KIUT, warstwa, d, ZASIEG_SIECI, zrodlo, niePusty)).odleglosc,
    })),
  );
}

const WAGA: Record<Poziom, number> = { stop: 0, uwaga: 1, 'brak danych': 2, ok: 3 };

/** Sprawdza wybrane kategorie (domyślnie wszystkie). Awaria jednego źródła nie przerywa reszty. */
export async function sprawdzZagrozenia(w: DaneWejsciowe, zakres?: Kategoria[]): Promise<Zagrozenie[]> {
  const ids = zakres?.length ? zakres : (Object.keys(KATEGORIE) as Kategoria[]);
  const wyniki = await Promise.all(
    ids.map(async (id): Promise<Zagrozenie> => {
      const r = await sprobuj(SPRAWDZENIA[id](w));
      return r.ok
        ? { id, nazwa: KATEGORIE[id], ...r.dane }
        : {
            id,
            nazwa: KATEGORIE[id],
            poziom: 'brak danych',
            fakt: `nie udało się sprawdzić (${r.blad})`,
            zrob: 'sprawdź ręcznie',
            zrodlo: '',
          };
    }),
  );
  return wyniki.sort((a, b) => WAGA[a.poziom] - WAGA[b.poziom]);
}
