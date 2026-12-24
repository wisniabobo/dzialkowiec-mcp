import { KONFIG } from '../config.js';
import type { BudynekIstniejacy, BudynekSasiada, OsDrogi, RodzajBudynku } from '../engine/typy.js';
import type { Dzialka } from '../geo/dzialka.js';
import {
  naLewo,
  type Obszar,
  odlegloscObszarow,
  type Pierscien,
  type Punkt,
  pole,
  przeciecie,
  ramkaObszaru,
  uprosc,
} from '../geo/geometria.js';
import { naPuwg, zPuwg92 } from '../geo/puwg.js';
import { type KategoriaDrogi, odlegloscOdJezdni } from '../law/wt.js';
import { BladZrodla, GODZINA, json, sprobuj } from './http.js';
import { doPamieci, zPamieci } from './pamiec.js';

interface Element {
  type: 'node' | 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { type: string; role: string; geometry?: { lat: number; lon: number }[] }[];
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
}

export interface ObiektLiniowy {
  rodzaj: 'kolej' | 'linia energetyczna' | 'droga ruchliwa' | 'ciek';
  nazwa: string;
  odleglosc: number;
}
export interface ObiektObszarowy {
  rodzaj: 'cmentarz' | 'las' | 'woda' | 'przemysł';
  nazwa: string;
  odleglosc: number;
}
export interface Usluga {
  rodzaj: string;
  nazwa: string;
  odleglosc: number;
}

export interface OtoczenieOsm {
  budynki: BudynekSasiada[];
  /** Budynki, które stoją na samej działce, w całości albo w części. */
  naDzialce: BudynekIstniejacy[];
  drogi: OsDrogi[];
  linie: ObiektLiniowy[];
  obszary: ObiektObszarowy[];
  uslugi: Usluga[];
  terenZabudowy: boolean;
  /** Czy znamy najbliższe otoczenie z OSM (drogi, linie, las). */
  blisko: boolean;
  /** Czy znamy dalsze otoczenie (kolej, główne drogi, cmentarze, usługi). */
  daleko: boolean;
}

const NIEMIESZKALNE = new Set([
  'garage',
  'garages',
  'shed',
  'carport',
  'industrial',
  'warehouse',
  'retail',
  'commercial',
  'office',
  'barn',
  'farm_auxiliary',
  'roof',
  'greenhouse',
  'service',
  'church',
  'chapel',
  'kiosk',
  'supermarket',
  'transformer_tower',
  'hangar',
  'ruins',
  'stable',
]);
const WYSOKOSC_TYPOWA: Record<string, number> = {
  house: 8.5,
  detached: 8.5,
  semidetached_house: 8.5,
  terrace: 8.5,
  apartments: 14,
  residential: 11,
  garage: 3,
  garages: 3,
  shed: 3,
  carport: 3,
  industrial: 8,
  warehouse: 8,
  retail: 6,
  commercial: 8,
  office: 14,
  school: 10,
  church: 16,
  farm_auxiliary: 6,
  barn: 7,
};

/** Co to za budynek według OpenStreetMap; „yes” znaczy tylko tyle, że jakiś stoi. */
const OPISY: Record<string, [string, RodzajBudynku]> = {
  house: ['dom jednorodzinny', 'mieszkalny'],
  detached: ['dom jednorodzinny', 'mieszkalny'],
  semidetached_house: ['połowa bliźniaka', 'mieszkalny'],
  terrace: ['dom szeregowy', 'mieszkalny'],
  bungalow: ['dom jednorodzinny', 'mieszkalny'],
  apartments: ['budynek wielorodzinny', 'mieszkalny'],
  residential: ['budynek mieszkalny', 'mieszkalny'],
  garage: ['garaż', 'transport'],
  garages: ['garaże', 'transport'],
  carport: ['wiata', 'transport'],
  shed: ['szopa', 'gospodarczy'],
  barn: ['stodoła', 'gospodarczy'],
  farm_auxiliary: ['budynek gospodarczy', 'gospodarczy'],
  greenhouse: ['szklarnia', 'gospodarczy'],
  industrial: ['budynek przemysłowy', 'przemysł'],
  warehouse: ['magazyn', 'magazyn'],
  retail: ['sklep', 'handel'],
  commercial: ['budynek usługowy', 'handel'],
  supermarket: ['sklep', 'handel'],
  kiosk: ['kiosk', 'handel'],
  office: ['biurowiec', 'biuro'],
  school: ['szkoła', 'oświata'],
  kindergarten: ['przedszkole', 'oświata'],
  church: ['kościół', 'oświata'],
  chapel: ['kaplica', 'oświata'],
  hospital: ['szpital', 'zdrowie'],
};

const kategoria = (t: Record<string, string>): KategoriaDrogi | null => {
  const ref = (t.ref ?? '').replace(/\s/g, '');
  switch (t.highway?.replace('_link', '')) {
    case 'motorway':
      return 'autostrada';
    case 'trunk':
      return /^S\d/i.test(ref) ? 'ekspresowa' : 'krajowa';
    case 'primary':
      return /^(DK)?\d{1,2}$/i.test(ref) ? 'krajowa' : 'wojewodzka';
    case 'secondary':
      return /^\d{3}$/.test(ref) ? 'wojewodzka' : 'powiatowa';
    case 'tertiary':
      return 'powiatowa';
    case 'residential':
    case 'unclassified':
    case 'living_street':
    case 'road':
      return 'gminna';
    default:
      return null;
  }
};
const NAZWA_KATEGORII: Record<KategoriaDrogi, string> = {
  autostrada: 'autostrada',
  ekspresowa: 'droga ekspresowa',
  krajowa: 'droga krajowa',
  wojewodzka: 'droga wojewódzka',
  powiatowa: 'droga powiatowa',
  gminna: 'droga gminna',
};

const USLUGI: [RegExp, string][] = [
  [/^school$/, 'szkoła'],
  [/^kindergarten$/, 'przedszkole'],
  [/^(clinic|doctors)$/, 'przychodnia'],
  [/^pharmacy$/, 'apteka'],
  [/^(supermarket|convenience)$/, 'sklep'],
  [/^(bus_stop|tram_stop)$/, 'przystanek'],
  [/^(station|halt)$/, 'stacja kolejowa'],
  [/^playground$/, 'plac zabaw'],
];

export async function pobierzOtoczenie(d: Dzialka): Promise<OtoczenieOsm> {
  const naGeo = (p: Punkt) => zPuwg92({ x: p.x + d.poczatek.x, y: p.y + d.poczatek.y });
  const zapisz = (p: Punkt) => {
    const g = naGeo(p);
    return `${g.szerokosc.toFixed(5)},${g.dlugosc.toFixed(5)}`;
  };
  const b = ramkaObszaru(d.obrys);
  const srodek = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const promienDzialki = Math.hypot(b.maxX - b.minX, b.maxY - b.minY) / 2;
  // Szukanie wokół jednego punktu jest dla serwera wielokrotnie tańsze niż wokół obrysu.
  // Nadmiar odcinamy potem dokładną odległością od granicy.
  const maly = promienDzialki <= 90;
  const obrys = maly ? [srodek] : uprosc(d.obrys[0] as Pierscien, Math.max(3, promienDzialki / 15));
  const ciag = (maly ? obrys : [...obrys, obrys[0] as Punkt]).slice(0, 14).map(zapisz).join(',');
  const wokol = (m: number) => `(around:${Math.round(m + (maly ? promienDzialki : 0))},${ciag})`;
  const wokolSrodka = (m: number) => `(around:${Math.round(m + promienDzialki)},${zapisz(srodek)})`;
  // Dwa osobne zapytania: najbliższe otoczenie jest potrzebne do obliczeń, reszta tylko uzupełnia obraz.
  const blisko = `(way${wokol(70)}[building];relation${wokol(70)}[building];way${wokol(60)}[highway];
way${wokol(150)}[power~"^(line|minor_line)$"];way${wokol(60)}[natural~"^(wood|water)$"];way${wokol(60)}[landuse=forest];
way${wokol(60)}[waterway~"^(river|stream|canal|ditch|drain)$"];);out tags geom qt 700;`;
  const daleko = `(way${wokol(300)}[highway~"^(motorway|trunk|primary)$"];way${wokol(300)}[railway~"^(rail|light_rail|narrow_gauge)$"];
way${wokol(200)}[landuse~"^(cemetery|industrial)$"];way${wokol(200)}[amenity=grave_yard];);out tags geom qt 200;
(nwr${wokolSrodka(1000)}[amenity~"^(school|kindergarten|clinic|doctors|pharmacy)$"];nwr${wokolSrodka(700)}[shop~"^(supermarket|convenience)$"];
node${wokolSrodka(700)}[highway=bus_stop];node${wokolSrodka(900)}[railway~"^(tram_stop|station|halt)$"];nwr${wokolSrodka(750)}[leisure=playground];);out tags center qt 250;`;
  const zLimitem = <T>(p: Promise<T>): Promise<T> => {
    let zegar: NodeJS.Timeout | undefined;
    const koniec = new Promise<never>((_, zle) => {
      zegar = setTimeout(
        () => zle(new BladZrodla('OpenStreetMap (Overpass)', `brak odpowiedzi w ${BUDZET / 1000} s`)),
        BUDZET,
      );
    });
    return Promise.race([p, koniec]).finally(() => clearTimeout(zegar));
  };
  const [b1, b2] = await Promise.all([zLimitem(zapytaj(blisko)), sprobuj(zLimitem(zapytaj(daleko)))]);
  return { ...przetworz([...b1, ...(b2.ok ? b2.dane : [])], d), blisko: true, daleko: b2.ok };
}

/** Ile budynku musi leżeć na działce, żeby to nie był błąd pomiaru przy granicy. */
export const naPewnoNaTerenie = (wspolne: number, m2: number): boolean =>
  wspolne > 15 || (wspolne > 4 && wspolne > 0.05 * m2);

/** Łączny czas na OpenStreetMap. Po nim analiza idzie dalej na danych z ewidencji. */
const BUDZET = 6500;

const DWA_TYGODNIE = 14 * 24 * GODZINA;

async function zapytaj(tresc: string): Promise<Element[]> {
  // Publiczne serwery Overpass mają limity, a okolica działki nie zmienia się z dnia na dzień.
  const klucz = `osm-1:${tresc}`;
  const bylo = await zPamieci<Element[]>(klucz, DWA_TYGODNIE);
  if (bylo) return bylo;
  let blad: unknown;
  const start = Date.now();
  for (const url of KONFIG.overpass) {
    const zostalo = BUDZET - (Date.now() - start);
    if (zostalo < 2000) break;
    try {
      const o = await json<{ elements?: Element[] }>(url, {
        zrodlo: 'OpenStreetMap (Overpass)',
        body: `data=${encodeURIComponent(`[out:json][timeout:8];${tresc}`)}`,
        naglowki: { 'content-type': 'application/x-www-form-urlencoded' },
        limitCzasu: Math.min(9000, zostalo),
        waznosc: 6 * GODZINA,
        proby: url === KONFIG.overpass[0] ? 2 : 1,
        przerwa: 900,
      });
      if (o.elements) {
        void doPamieci(klucz, o.elements);
        return o.elements;
      }
    } catch (e) {
      blad ??= e;
    }
  }
  throw blad ?? new BladZrodla('OpenStreetMap (Overpass)', 'żaden serwer nie odpowiedział');
}

export function przetworz(elementy: Element[], d: Dzialka): Omit<OtoczenieOsm, 'blisko' | 'daleko'> {
  const lok = (g: { lat: number; lon: number }): Punkt => {
    const p = naPuwg(g.lon, g.lat);
    return { x: p.x - d.poczatek.x, y: p.y - d.poczatek.y };
  };
  const doDzialki = (l: Punkt[], zamkniety: boolean) =>
    odlegloscObszarow(d.obrys, zamkniety ? [l] : l.length > 1 ? l.slice(1).map((q, i) => [l[i] as Punkt, q, q]) : [l]);

  const w: Omit<OtoczenieOsm, 'blisko' | 'daleko'> = {
    budynki: [],
    naDzialce: [],
    drogi: [],
    linie: [],
    obszary: [],
    uslugi: [],
    terenZabudowy: false,
  };
  const surowe: { l: Punkt[]; t: Record<string, string> }[] = [];
  for (const e of elementy) {
    const t = e.tags ?? {};
    if (t.building && t.building !== 'no') {
      const obrysy: Obszar =
        e.type === 'relation'
          ? (e.members ?? [])
              .filter((m) => m.role === 'outer' && m.geometry && m.geometry.length > 3)
              .map((m) => naLewo((m.geometry as { lat: number; lon: number }[]).slice(0, -1).map(lok)))
          : e.geometry && e.geometry.length > 3
            ? [naLewo(e.geometry.slice(0, -1).map(lok))]
            : [];
      if (!obrysy.length) continue;
      const m2 = pole(obrysy);
      if (m2 < 12) continue;
      const h = Number.parseFloat((t.height ?? '').replace(',', '.'));
      const n = Number.parseFloat(t['building:levels'] ?? '');
      const dach = Number.parseFloat(t['roof:levels'] ?? '0') || 0;
      const znana = h > 1 || n > 0;
      const budynek: BudynekSasiada = {
        rzut: obrysy.map((r) => uprosc(r, 0.15)),
        wysokosc: h > 1 ? h : n > 0 ? n * 3 + 1 + dach * 2.5 : (WYSOKOSC_TYPOWA[t.building] ?? (m2 < 45 ? 3 : 8)),
        wysokoscZ: znana ? 'dane' : 'szacunek',
        mieszkalny: !NIEMIESZKALNE.has(t.building) && m2 >= 45,
      };
      const wspolne = pole(przeciecie(obrysy, d.obrys));
      if (naPewnoNaTerenie(wspolne, m2)) {
        // „building=yes” nie mówi, co to jest, więc nie zgadujemy przeznaczenia.
        const [opis, rodzaj] = OPISY[t.building] ?? ['budynek o nieznanym przeznaczeniu', 'inny'];
        const kondygnacje = n > 0 ? Math.round(n) + Math.round(dach) : undefined;
        w.naDzialce.push({
          ...budynek,
          opis,
          rodzaj,
          wielorodzinny:
            rodzaj === 'mieszkalny' && (t.building === 'apartments' || (kondygnacje ?? 0) >= 3) ? true : undefined,
          powierzchnia: Math.round(m2),
          naTerenie: Math.round(wspolne),
          kondygnacje,
        });
      }
      if (wspolne <= 0.5 * m2) w.budynki.push(budynek);
      continue;
    }
    if (e.geometry && e.geometry.length > 1) {
      const l = e.geometry.map(lok);
      if (t.highway) surowe.push({ l, t });
      if (t.railway)
        w.linie.push({ rodzaj: 'kolej', nazwa: t.name ?? 'linia kolejowa', odleglosc: doDzialki(l, false) });
      if (t.power) {
        const kv = Math.round(Number.parseInt((t.voltage ?? '').split(';')[0] ?? '', 10) / 1000);
        w.linie.push({
          rodzaj: 'linia energetyczna',
          nazwa: kv > 0 ? `linia ${kv} kV` : 'linia napowietrzna',
          odleglosc: doDzialki(l, false),
        });
      }
      if (t.waterway) w.linie.push({ rodzaj: 'ciek', nazwa: t.name ?? 'ciek lub rów', odleglosc: doDzialki(l, false) });
      const obszar =
        t.landuse === 'cemetery' || t.amenity === 'grave_yard'
          ? 'cmentarz'
          : t.landuse === 'forest' || t.natural === 'wood'
            ? 'las'
            : t.landuse === 'industrial'
              ? 'przemysł'
              : t.natural === 'water'
                ? 'woda'
                : null;
      if (obszar && l.length > 3)
        w.obszary.push({ rodzaj: obszar, nazwa: t.name ?? '', odleglosc: doDzialki(naLewo(l.slice(0, -1)), true) });
    }
    const srodek = e.center ?? (e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : null);
    const typ = [t.amenity, t.shop, t.highway, t.railway, t.leisure].find((v) => v && USLUGI.some(([r]) => r.test(v)));
    if (srodek && typ) {
      const p = lok(srodek);
      w.uslugi.push({
        rodzaj: (USLUGI.find(([r]) => r.test(typ)) as [RegExp, string])[1],
        nazwa: t.name ?? '',
        odleglosc: odlegloscObszarow(d.obrys, [[p, p, p]]),
      });
    }
  }

  // Teren zabudowy w rozumieniu ustawy o drogach oceniamy po gęstości budynków wokół działki.
  w.terenZabudowy = w.budynki.length >= 4;
  for (const { l, t } of surowe) {
    const k = kategoria(t);
    const odl = doDzialki(l, false);
    if (k && ['autostrada', 'ekspresowa', 'krajowa', 'wojewodzka'].includes(k) && odl < 300)
      w.linie.push({
        rodzaj: 'droga ruchliwa',
        nazwa: [NAZWA_KATEGORII[k], t.ref ?? t.name].filter(Boolean).join(' '),
        odleglosc: odl,
      });
    if (
      odl > 60 ||
      /^(footway|path|cycleway|steps|pedestrian|track|corridor|platform|proposed|construction)$/.test(t.highway ?? '')
    )
      continue;
    const szer =
      Number.parseFloat(t.width ?? '') ||
      (Number.parseInt(t.lanes ?? '', 10) || (k === 'gminna' || !k ? 1.8 : 2.1)) * 3;
    const wymagana = k ? odlegloscOdJezdni(k, w.terenZabudowy) : 0;
    w.drogi.push({
      linia: l,
      nazwa: t.name ?? t.ref ?? '',
      bufor: k ? szer / 2 + wymagana : 0,
      opis: k ? `${NAZWA_KATEGORII[k]}: ${wymagana} m od krawędzi jezdni` : 'droga wewnętrzna',
    });
  }
  const najblizsze = <T extends { rodzaj: string; nazwa: string; odleglosc: number }>(lista: T[]) => {
    const m = new Map<string, T>();
    for (const x of lista) {
      const klucz = `${x.rodzaj}|${x.nazwa}`;
      const y = m.get(klucz);
      if (!y || x.odleglosc < y.odleglosc) m.set(klucz, x);
    }
    return [...m.values()].sort((a, b) => a.odleglosc - b.odleglosc);
  };
  w.linie = najblizsze(w.linie);
  w.obszary = najblizsze(w.obszary);
  w.uslugi = w.uslugi.sort((a, b) => a.odleglosc - b.odleglosc);
  return w;
}
