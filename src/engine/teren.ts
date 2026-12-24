import type { Dzialka } from '../geo/dzialka.js';
import {
  type Obszar,
  obroc,
  obrocObszar,
  odleglosc,
  odlegloscOdBrzegu,
  odlegloscOdOdcinka,
  odsun,
  otoczLinie,
  type Pierscien,
  type Punkt,
  pole,
  polePierscienia,
  prostokat,
  przeciecie,
  ramka,
  ramkaObszaru,
  roznica,
  srodekCiezkosci,
  suma,
} from '../geo/geometria.js';
import * as WT from '../law/wt.js';
import { liczbaKlatek } from './pum.js';
import { RODZAJE } from './rodzaje.js';
import { Siatka } from './siatka.js';
import { godzinySlonca, type PozycjaSlonca, przeszkoda, przeszkodyBryly } from './slonce.js';
import type { BilansTerenu, Bryla, GrupaMiejsc, Otoczenie, Parkowanie, Zabudowa, Zagospodarowanie } from './typy.js';

export interface DaneTerenu {
  dzialka: Dzialka;
  zabudowa: Zabudowa;
  bryly: Bryla[];
  /** Budynki, które zostają na działce. */
  stoja?: Obszar;
  /** Kierunek główny zabudowy [rad]; siatka i parkingi ustawiają się równolegle do niej. */
  kat: number;
  otoczenie: Otoczenie;
  parkowanie: Parkowanie;
  miejsca: number;
  mieszkania: number;
  /** Potrzebna powierzchnia jednego poziomu garażu [m²]. */
  garaz: number;
  poziomyGarazu: number;
  /** Słońce w oknie ±4 h (§ 33 ust. 3). */
  sloncePlacu: PozycjaSlonca[];
  srodmiejska: boolean;
  /** Wariant maksymalny: garaż dochodzi niemal do granicy (§ 11 ust. 6), a klatek jest mniej. */
  maks?: boolean;
}

export interface WynikTerenu {
  teren: Zagospodarowanie;
  naziemne: number;
  bilans: BilansTerenu;
  /** Czego nie udało się zmieścić, słowami. */
  braki: string[];
  /** Numery budynków (z `bryly`), przy których nie zmieścił się podjazd. */
  bezPodjazdu: number[];
}

interface ModulParkingu {
  /** Przekrój: 0 = dwa rzędy, 1 = rząd nad drogą manewrową, 2 = rząd pod nią. */
  typ: 0 | 1 | 2;
  /** Rzędy biegną wzdłuż osi y zamiast x. */
  obrocony: boolean;
  miejsc: number;
  w: number;
  h: number;
  stanowiska: Pierscien[];
  manewrowa: Pierscien;
  /** Punkty tuż za drogą manewrową, z których można na nią wjechać (końce i otwarty bok). */
  wjazdy: Punkt[];
}

const S = WT.STANOWISKO;
/** Jak daleko za krawędzią drogi manewrowej sprawdzamy, czy da się do niej dojechać [m]. */
const PRZED = 1.6;
/** Miejsce przed domem oddalone od ulicy najwyżej tyle ma wjazd wprost z niej [m]. */
const WPROST_Z_ULICY = 3;
const przesun = (r: Pierscien, x: number, y: number): Pierscien => r.map((p) => ({ x: p.x + x, y: p.y + y }));
const obrocModul = (m: ModulParkingu): ModulParkingu => {
  // Zamiana osi (x, y) → (y, x) z odwróceniem kolejności, żeby zachować kierunek obrysu.
  const z = (r: Pierscien) => r.map((p) => ({ x: p.y, y: p.x })).reverse();
  return {
    typ: m.typ,
    obrocony: true,
    miejsc: m.miejsc,
    w: m.h,
    h: m.w,
    stanowiska: m.stanowiska.map(z),
    manewrowa: z(m.manewrowa),
    wjazdy: m.wjazdy.map((p) => ({ x: p.y, y: p.x })),
  };
};

function rzad(k: number, y: number): Pierscien[] {
  return Array.from({ length: k }, (_, i) => prostokat(i * S.szerokosc, y, (i + 1) * S.szerokosc, y + S.dlugosc));
}
/** Końce drogi manewrowej leżącej między y0 a y0 + 5 m oraz, przy jednym rzędzie, punkty wzdłuż wolnego boku. */
const wjazdy = (dl: number, y0: number, wolnyBok?: number): Punkt[] => {
  const y = y0 + S.manewrowa / 2;
  const bok = wolnyBok === undefined ? [] : [0.2, 0.5, 0.8].map((t) => ({ x: dl * t, y: wolnyBok }));
  return [{ x: -PRZED, y }, { x: dl + PRZED, y }, ...bok];
};
const pojedynczy = (k: number): ModulParkingu => ({
  typ: 1,
  obrocony: false,
  miejsc: k,
  w: k * S.szerokosc,
  h: S.dlugosc + S.manewrowa,
  stanowiska: rzad(k, S.manewrowa),
  manewrowa: prostokat(0, 0, k * S.szerokosc, S.manewrowa),
  wjazdy: wjazdy(k * S.szerokosc, 0, -PRZED),
});
const pojedynczyDol = (k: number): ModulParkingu => ({
  ...pojedynczy(k),
  typ: 2,
  stanowiska: rzad(k, 0),
  manewrowa: prostokat(0, S.dlugosc, k * S.szerokosc, S.dlugosc + S.manewrowa),
  wjazdy: wjazdy(k * S.szerokosc, S.dlugosc, S.dlugosc + S.manewrowa + PRZED),
});
const podwojny = (k: number): ModulParkingu => ({
  typ: 0,
  obrocony: false,
  miejsc: 2 * k,
  w: k * S.szerokosc,
  h: 2 * S.dlugosc + S.manewrowa,
  stanowiska: [...rzad(k, 0), ...rzad(k, S.dlugosc + S.manewrowa)],
  manewrowa: prostokat(0, S.dlugosc, k * S.szerokosc, S.dlugosc + S.manewrowa),
  wjazdy: wjazdy(k * S.szerokosc, S.dlugosc),
});

/** Pasy przekroju parkingu [od, do] w metrach: gdzie stoją auta, a gdzie jest droga manewrowa. */
const PRZEKROJE: { auta: [number, number][]; jazda: [number, number] }[] = [
  {
    auta: [
      [0, S.dlugosc],
      [S.dlugosc + S.manewrowa, 2 * S.dlugosc + S.manewrowa],
    ],
    jazda: [S.dlugosc, S.dlugosc + S.manewrowa],
  },
  { auta: [[S.manewrowa, S.manewrowa + S.dlugosc]], jazda: [0, S.manewrowa] },
  { auta: [[0, S.dlugosc]], jazda: [S.dlugosc, S.dlugosc + S.manewrowa] },
];

const DUZE = [20, 15, 12, 10, 8, 6].map(podwojny);
const MALE = [
  podwojny(5),
  pojedynczy(10),
  pojedynczyDol(10),
  podwojny(4),
  pojedynczy(8),
  pojedynczyDol(8),
  podwojny(3),
  pojedynczy(6),
  pojedynczyDol(6),
  pojedynczy(5),
  pojedynczyDol(5),
  pojedynczy(4),
  pojedynczyDol(4),
  pojedynczy(3),
  pojedynczyDol(3),
  pojedynczy(2),
  pojedynczyDol(2),
];
const zObrotem = (m: ModulParkingu[]) => m.flatMap((k) => [k, obrocModul(k)]);
const DUZE_O = zObrotem(DUZE);
const MALE_O = zObrotem(MALE);

export function zaplanujTeren(d: DaneTerenu): WynikTerenu {
  // Dwie kolejności: raz pierwszeństwo ma parking, raz plac zabaw. Wygrywa układ z mniejszą liczbą braków.
  const a = plan(d, false);
  if (a.braki.length === 0) return a;
  const b = plan(d, true);
  const ocena = (w: WynikTerenu) => w.braki.length * 1000 - w.naziemne;
  return ocena(b) < ocena(a) ? b : a;
}

function plan(d: DaneTerenu, najpierwPlac: boolean): WynikTerenu {
  const R = (o: Obszar) => obrocObszar(o, -d.kat);
  const dzialka = R(d.dzialka.obrys);
  const nowe = suma(d.bryly.map((b) => R([b.rzut])[0] as Pierscien));
  const stoja = d.stoja?.length ? przeciecie(R(d.stoja), dzialka) : [];
  const budynki = stoja.length ? suma([...nowe, ...stoja]) : nowe;
  const okna = d.otoczenie.budynki.filter((s) => s.mieszkalny).flatMap((s) => R(s.rzut));
  const linie = (droga: boolean) =>
    d.dzialka.boki
      .filter((b) => (b.sasiedztwo === 'droga') === droga)
      .map((b) => b.punkty.map((p) => obroc(p, -d.kat)));
  let drogi = linie(true);
  let inne = linie(false);
  const braki: string[] = [];
  const rodzaj = RODZAJE[d.zabudowa];
  /** Place manewrowe przy dokach: twarda nawierzchnia, na której nic innego nie stanie. */
  const place = d.bryly.flatMap((b) => (b.plac ? R([b.plac]) : []));
  if (drogi.length === 0) {
    // Bez rozpoznanej drogi zakładamy wjazd od boku A; mówi o tym osobna uwaga w wyniku.
    drogi = inne.slice(0, 1);
    inne = inne.slice(1);
  }
  const bufory = (l: Punkt[][], m: number): Obszar => (m > 0 ? suma(l.flatMap((x) => otoczLinie(x, m))) : []);
  const bez = (o: Obszar, ...co: Obszar[]) => co.reduce((s, c) => (c.length ? roznica(s, c) : s), o);
  const wokol = (o: Obszar, m: number) => (o.length ? odsun(o, m, false) : []);

  const g = Siatka.dla(dzialka);
  const c = g.pole;
  const pol = (m: number) => Math.ceil(m / c - 1e-6);
  const ile = g.w * g.h;
  const zajete = new Uint8Array(ile);
  const zaznacz = (m: Uint8Array, r: Pierscien, zapas: number, wartosc: 0 | 1) => {
    const b = ramka(r);
    const x0 = Math.max(0, Math.floor((b.minX - zapas - g.ramka.minX) / c + 1e-6));
    const y0 = Math.max(0, Math.floor((b.minY - zapas - g.ramka.minY) / c + 1e-6));
    const x1 = Math.min(g.w, Math.ceil((b.maxX + zapas - g.ramka.minX) / c - 1e-6));
    const y1 = Math.min(g.h, Math.ceil((b.maxY + zapas - g.ramka.minY) / c - 1e-6));
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) m[y * g.w + x] = wartosc;
  };
  /** Wielokąt ustawiony skośnie do siatki: zaznaczamy pola, których środek w nim leży. */
  const zaznaczWielokat = (m: Uint8Array, r: Pierscien) => {
    const w = g.maska([r]);
    for (let i = 0; i < ile; i++) if (w[i]) m[i] = 1;
  };
  const iloczyn = (a: Uint8Array, zakazane: Uint8Array) => {
    const w = new Uint8Array(ile);
    for (let i = 0; i < ile; i++) w[i] = a[i] && !zakazane[i] ? 1 : 0;
    return w;
  };

  // Pole siatki liczy się po środku, więc cofamy granicę o pół przekątnej: narożnik pola nie wyjdzie poza działkę.
  const wGranicach = odsun(dzialka, -0.71 * c);
  // Strefy z § 16: grupy do 10 miejsc oraz większe.
  const strefaMala = g.maska(
    bez(
      wGranicach,
      bufory(inne, WT.parkingOdGranicy(10)),
      // Odległość od okien dotyczy mieszkań, szkół i lecznic, a nie biur, sklepów i hal (§ 16 ust. 1).
      wokol(budynki, rodzaj.mieszkalny ? WT.parkingOdOkna(10) : 1.5),
      wokol(okna, WT.parkingOdOkna(10)),
    ),
  );
  const strefaDuza = g.maska(
    bez(
      wGranicach,
      bufory(inne, WT.parkingOdGranicy(11)),
      wokol(budynki, rodzaj.mieszkalny ? WT.parkingOdOkna(11) : 1.5),
      wokol(okna, WT.parkingOdOkna(11)),
    ),
  );
  const strefaJezdna = g.maska(bez(wGranicach, bufory(inne, 0.5), wokol(budynki, 1.5)));
  const osJezdni = g.maska(bez(dzialka, bufory(inne, 2.5), wokol(budynki, 3.6)));
  const polaDrogi: number[] = [];
  {
    const przy = g.maska(przeciecie(dzialka, bufory(drogi, Math.max(2, 2 * c))));
    for (let i = 0; i < ile; i++) if (przy[i] && osJezdni[i]) polaDrogi.push(i);
  }
  const odDrogi = g.odleglosci(polaDrogi, osJezdni).d;
  /** Pola tuż przy granicy z drogą: droga manewrowa, która ich dotyka, ma wjazd wprost z ulicy. */
  const przyUlicy = g.maska(przeciecie(dzialka, bufory(drogi, Math.max(1.2, 1.5 * c))));

  for (const p of place) zaznaczWielokat(zajete, p);

  const parkingi: GrupaMiejsc[] = [];
  const duzeGrupy: Pierscien[] = [];
  const zakazStanowisk = new Uint8Array(ile);
  let plac: Pierscien | undefined;
  let odpady: Pierscien | undefined;
  let rekreacja: Pierscien | undefined;

  /**
   * Jak długi rząd (w polach) zmieści się od danego pola w prawo albo, dla modułu obróconego, w górę.
   * Jeden przebieg po siatce obsługuje wszystkie długości modułu o tym samym przekroju.
   */
  const dlugosciRzedow = (typ: 0 | 1 | 2, obrocony: boolean, auta: Uint8Array, jazda: Uint8Array) => {
    const { auta: pasyAut, jazda: pasJazdy } = PRZEKROJE[typ] as (typeof PRZEKROJE)[number];
    const naPola = ([od, doo]: [number, number]) =>
      [Math.floor(od / c + 1e-6), Math.ceil(doo / c - 1e-6)] as [number, number];
    const pasy = [...pasyAut.map((p) => ({ p: naPola(p), m: auta })), { p: naPola(pasJazdy), m: jazda }];
    const glebokosc = Math.max(...pasy.map((q) => q.p[1]));
    // Wzdłuż osi modułu biegnie `i`, w poprzek `j`; dla obróconego zamieniają się rolami.
    const [n, m, krokI, krokJ] = obrocony ? [g.h, g.w, g.w, 1] : [g.w, g.h, 1, g.w];
    const t = new Int16Array(ile);
    const wolne = pasy.map(({ m: maska }) => {
      // Ile kolejnych wolnych pól w poprzek, licząc od danego w stronę rosnącego j.
      const w = new Int16Array(ile);
      for (let i = 0; i < n; i++) {
        let ciag = 0;
        for (let j = m - 1; j >= 0; j--) {
          const q = i * krokI + j * krokJ;
          ciag = maska[q] ? ciag + 1 : 0;
          w[q] = ciag;
        }
      }
      return w;
    });
    let maks = 0;
    for (let j = 0; j + glebokosc <= m; j++) {
      let ciag = 0;
      for (let i = n - 1; i >= 0; i--) {
        const q = i * krokI + j * krokJ;
        let miesci = true;
        for (let k = 0; k < pasy.length && miesci; k++) {
          const [od, doo] = (pasy[k] as (typeof pasy)[number]).p;
          miesci = ((wolne[k] as Int16Array)[q + od * krokJ] as number) >= doo - od;
        }
        ciag = miesci ? ciag + 1 : 0;
        t[q] = ciag;
        if (ciag > maks) maks = ciag;
      }
    }
    return { t, maks };
  };

  /** Najtańsze (najbliżej drogi) miejsce dla modułu. Zwraca lewy dolny róg w metrach. */
  const znajdz = (
    m: ModulParkingu,
    rzedy: { t: Int16Array; maks: number },
    zakazane: { m: ModulParkingu; x: number; y: number }[],
  ): { x: number; y: number; koszt: number } | null => {
    const w = pol(m.w);
    const h = pol(m.h);
    const potrzeba = m.obrocony ? h : w;
    if (rzedy.maks < potrzeba) return null;
    const mr = ramka(m.manewrowa);
    const man = {
      x: Math.floor(mr.minX / c + 1e-6),
      y: Math.floor(mr.minY / c + 1e-6),
      w: Math.ceil(mr.maxX / c - 1e-6) - Math.floor(mr.minX / c + 1e-6),
      h: Math.ceil(mr.maxY / c - 1e-6) - Math.floor(mr.minY / c + 1e-6),
    };
    const wjazdyPol = m.wjazdy.map((p) => ({ x: Math.floor(p.x / c), y: Math.floor(p.y / c) }));
    const omijane = zakazane.filter((z) => z.m === m);
    const dojazd = (x: number, y: number): number => {
      let k = Infinity;
      for (const p of wjazdyPol) {
        const px = x + p.x;
        const py = y + p.y;
        // Wjazd wypada poza działką: liczy się tylko wtedy, gdy koniec drogi manewrowej leży przy ulicy.
        const wx = Math.min(x + man.x + man.w - 1, Math.max(x + man.x, px));
        const wy = Math.min(y + man.y + man.h - 1, Math.max(y + man.y, py));
        if (przyUlicy[wy * g.w + wx]) return 0;
        if (px < 0 || py < 0 || px >= g.w || py >= g.h) continue;
        const i = py * g.w + px;
        if (!zajete[i]) k = Math.min(k, odDrogi[i] as number);
      }
      return k;
    };
    let naj: { x: number; y: number; koszt: number } | null = null;
    for (let y = 0; y + h <= g.h; y++)
      for (let x = 0; x + w <= g.w; x++) {
        if ((rzedy.t[y * g.w + x] as number) < potrzeba) continue;
        const k = dojazd(x, y);
        if (!(k < Infinity) || (naj && k >= naj.koszt)) continue;
        if (omijane.some((z) => Math.abs(z.x - x) * c < 3 && Math.abs(z.y - y) * c < 3)) continue;
        naj = { x, y, koszt: k };
      }
    return naj && { x: g.ramka.minX + naj.x * c, y: g.ramka.minY + naj.y * c, koszt: naj.koszt };
  };

  /** Osie, którymi można jechać przy obecnym układzie parkingów i pozostałych elementów. */
  const osieJazdy = (): Uint8Array => {
    const o = osJezdni.slice();
    // Pół szerokości jezdni minus zapas na zaokrąglenie do pól. Bez niego oś 5-metrowej drogi między rzędami znika.
    const zapas = Math.max(0.3, 2.5 - 1.5 * c);
    for (const p of parkingi) for (const s of p.stanowiska) zaznacz(o, s, zapas, 0);
    for (const r of [plac, odpady, rekreacja]) if (r) zaznacz(o, r, 1.5, 0);
    for (const p of parkingi) {
      const m = ramka(p.manewrowa);
      const [sx, sy] = [(m.minX + m.maxX) / 2, (m.minY + m.maxY) / 2];
      if (m.maxX - m.minX >= m.maxY - m.minY) zaznacz(o, prostokat(m.minX, sy - c, m.maxX, sy + c), 0, 1);
      else zaznacz(o, prostokat(sx - c, m.minY, sx + c, m.maxY), 0, 1);
    }
    return o;
  };
  const najblizszePole = (dist: Float64Array, r: Pierscien): number => {
    const [x0, y0, x1, y1] = g.zakres(ramka(r));
    let cel = -1;
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = y * g.w + x;
        if ((dist[i] as number) < (cel < 0 ? Infinity : (dist[cel] as number))) cel = i;
      }
    return cel;
  };
  const zrodlaJazdy = (o: Uint8Array): number[] => {
    const z: number[] = [];
    for (let i = 0; i < ile; i++) if (o[i] && przyUlicy[i]) z.push(i);
    return z.length ? z : polaDrogi.filter((i) => o[i]);
  };
  const wszystkieDostepne = (): boolean => {
    const o = osieJazdy();
    const m = g.osiagalne(zrodlaJazdy(o), o);
    return parkingi.every((p) => {
      const [x0, y0, x1, y1] = g.zakres(ramka(p.manewrowa));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (m[y * g.w + x]) return true;
      return false;
    });
  };

  const postawParking = (cel: number): number => {
    let zostalo = cel;
    const zakazane: { m: ModulParkingu; x: number; y: number }[] = [];
    // Wolnego miejsca tylko ubywa, więc przekrój, który raz się nie zmieścił, można pominąć na dobre.
    const wyczerpane = new Set<string>();
    let cofniecia = 0;
    for (let i = 0; i < 60 && zostalo > 0; i++) {
      let postawiono = false;
      for (const [moduly, strefa, duze] of [
        [DUZE_O, strefaDuza, true],
        [MALE_O, strefaMala, false],
      ] as const) {
        if (duze && zostalo <= 12) continue;
        const auta = iloczyn(iloczyn(strefa, zajete), zakazStanowisk);
        const jazda = iloczyn(strefaJezdna, zajete);
        const rzedy = new Map<number, ReturnType<typeof dlugosciRzedow>>();
        for (const m of moduly) {
          if (m.miejsc > zostalo + (duze ? 2 : 1)) continue;
          const klucz = m.typ * 2 + Number(m.obrocony);
          const naZawsze = `${duze}/${klucz}`;
          if (wyczerpane.has(naZawsze)) continue;
          const r = rzedy.get(klucz) ?? dlugosciRzedow(m.typ, m.obrocony, auta, jazda);
          rzedy.set(klucz, r);
          if (r.maks < pol((duze ? 6 : 2) * S.szerokosc)) wyczerpane.add(naZawsze);
          const p = znajdz(m, r, zakazane);
          if (!p) continue;
          const kopia = [zajete.slice(), zakazStanowisk.slice()] as const;
          const grupa = {
            stanowiska: m.stanowiska.map((s) => przesun(s, p.x, p.y)).slice(0, zostalo),
            manewrowa: przesun(m.manewrowa, p.x, p.y),
          };
          parkingi.push(grupa);
          for (const s of grupa.stanowiska) {
            zaznacz(zajete, s, 0, 1);
            // Grupy muszą dzielić co najmniej 5 m, inaczej liczą się jako jedna (§ 16 ust. 3).
            zaznacz(zakazStanowisk, s, 5, 1);
          }
          zaznacz(zajete, grupa.manewrowa, 0, 1);
          postawiono = true;
          if (!wszystkieDostepne()) {
            // Nowa grupa odcięła dojazd sobie albo innej: cofamy i szukamy dalej.
            parkingi.pop();
            zajete.set(kopia[0]);
            zakazStanowisk.set(kopia[1]);
            zakazane.push({ m, x: Math.round((p.x - g.ramka.minX) / c), y: Math.round((p.y - g.ramka.minY) / c) });
            if (++cofniecia > 14) return cel - zostalo;
            break;
          }
          if (grupa.stanowiska.length > 10) duzeGrupy.push(prostokatZRamki(grupa.stanowiska.flat()));
          zostalo -= grupa.stanowiska.length;
          break;
        }
        if (postawiono) break;
      }
      if (!postawiono) break;
    }
    return cel - zostalo;
  };

  const przeszkody = [
    ...d.bryly.flatMap((b) => przeszkodyBryly({ ...b, rzut: R([b.rzut])[0] as Pierscien })),
    ...d.otoczenie.budynki.map((s) => przeszkoda(R(s.rzut), s.wysokosc)),
  ];
  const cs = Math.cos(-d.kat);
  const sn = Math.sin(-d.kat);
  const slonce = d.sloncePlacu.map((s) => ({ ...s, dx: s.dx * cs - s.dy * sn, dy: s.dx * sn + s.dy * cs }));
  const srodekZabudowy = srodekCiezkosci(nowe);

  /**
   * Prostokąt o danej powierzchni w dozwolonej masce; `koszt` rozstrzyga między miejscami.
   * `najmniej` to szybkie oszacowanie kosztu od dołu: miejsc, które nie mogą już wygrać, nie liczymy.
   */
  const postawProstokat = (
    m2: number,
    maska: Uint8Array,
    proporcje: number[],
    koszt: (r: Pierscien) => number,
    probki = 500,
    najmniej: (r: Pierscien) => number = () => -Infinity,
  ): Pierscien | undefined => {
    const s = g.prefiks(maska);
    let naj: { r: Pierscien; k: number } | null = null;
    const miejsca: { r: Pierscien; od: number }[] = [];
    for (const q of proporcje) {
      const w = pol(Math.sqrt(m2 * q));
      const h = Math.max(1, Math.ceil(m2 / (w * c) / c - 1e-6));
      const wolne: [number, number][] = [];
      for (let y = 0; y + h <= g.h; y++)
        for (let x = 0; x + w <= g.w; x++) if (g.pelny(s, x, y, w, h)) wolne.push([x, y]);
      const krok = Math.max(1, Math.floor(wolne.length / probki));
      for (let i = 0; i < wolne.length; i += krok) {
        const [x, y] = wolne[i] as [number, number];
        const r = g.prostokat(x, y, w, h);
        miejsca.push({ r, od: najmniej(r) });
      }
    }
    miejsca.sort((p, q) => p.od - q.od);
    for (const { r, od } of miejsca) {
      if (naj && od >= naj.k) break;
      const k = koszt(r);
      if (k < Infinity && (!naj || k < naj.k)) naj = { r, k };
    }
    return naj?.r;
  };

  const postawPlac = () => {
    const m2 = WT.placZabaw(d.mieszkania);
    if (!m2) return;
    const odStanowisk: Obszar = parkingi.map((p) => prostokatZRamki(p.stanowiska.flat()));
    const strefa = bez(
      wGranicach,
      wokol(budynki, WT.PLAC_ZABAW_ODLEGLOSC),
      wokol(okna, WT.PLAC_ZABAW_ODLEGLOSC),
      bufory(drogi, WT.PLAC_ZABAW_ODLEGLOSC),
      bufory(inne, 1),
      odStanowisk.length ? odsun(suma(odStanowisk), 7, false) : [],
      duzeGrupy.length ? odsun(suma(duzeGrupy), 10, false) : [],
      odpady ? odsun([odpady], WT.ODPADY.odPlacuZabaw, false) : [],
    );
    const min = d.srodmiejska ? 1 : 2;
    const pelneSlonce = slonce.length * ((slonce[1]?.godzina ?? 0) - (slonce[0]?.godzina ?? 0));
    const daleko = (r: Pierscien) => {
      const b = ramka(r);
      return odleglosc({ x: b.minX, y: b.minY }, srodekZabudowy) * 0.1;
    };
    // Godziny słońca pamiętamy z dokładnością do metra, bo sąsiednie miejsca pytają o te same punkty.
    const znane = new Map<string, number>();
    const godziny = (x: number, y: number) => {
      const p = { x: Math.round(x), y: Math.round(y) };
      const klucz = `${p.x},${p.y}`;
      const h = znane.get(klucz) ?? godzinySlonca(p, 0.1, null, przeszkody, slonce);
      znane.set(klucz, h);
      return h;
    };
    plac = postawProstokat(
      m2,
      iloczyn(g.maska(strefa), zajete),
      [1, 1.6, 0.625, 2.5, 0.4],
      (r) => {
        const b = ramka(r);
        const probki: number[] = [];
        for (const [u, v] of [
          [0.5, 0.5],
          [0.2, 0.2],
          [0.8, 0.8],
          [0.8, 0.2],
          [0.2, 0.8],
        ] as const) {
          probki.push(godziny(b.minX + (b.maxX - b.minX) * u, b.minY + (b.maxY - b.minY) * v));
          // Trzy zacienione punkty z pięciu przekreślają miejsce, reszty nie trzeba sprawdzać.
          if (probki.filter((h) => h < min).length >= 3) return Infinity;
        }
        const srednia = probki.reduce((x, y) => x + y, 0) / probki.length;
        return -srednia * 4 + daleko(r);
      },
      160,
      (r) => -pelneSlonce * 4 + daleko(r),
    );
    if (plac) {
      zaznacz(zajete, plac, 0, 1);
      zaznacz(zakazStanowisk, plac, WT.parkingOdOkna(10), 1);
    } else braki.push(`plac zabaw ${Math.ceil(m2)} m² (10 m od okien i drogi)`);
  };

  const postawOdpady = () => {
    if (!rodzaj.ciagly) return;
    const strefa = bez(
      wGranicach,
      wokol(budynki, WT.ODPADY.odOkna),
      wokol(okna, WT.ODPADY.odOkna),
      bufory(inne, WT.ODPADY.odGranicy),
      plac ? odsun([plac], WT.ODPADY.odPlacuZabaw, false) : [],
    );
    const maksOd = (r: Pierscien) => {
      const b = ramka(r);
      const s = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
      const daleko = Math.max(
        ...d.bryly.map((x) =>
          Math.max(
            ...R([x.rzut])
              .flat()
              .map((p) => odleglosc(p, s)),
          ),
        ),
      );
      return daleko * 0.8 > WT.ODPADY.maksDojscie ? Infinity : (odDrogi[g.indeks(s)] ?? Infinity);
    };
    odpady = postawProstokat(d.mieszkania > 60 ? 30 : 18, iloczyn(g.maska(strefa), zajete), [2, 0.5], maksOd);
    if (odpady) zaznacz(zajete, odpady, 0, 1);
  };

  // Garaż podziemny: obrys rośnie wokół budynku, aż osiągnie potrzebną powierzchnię.
  let garaz: Zagospodarowanie['garaz'];
  let wjazd: Pierscien | undefined;
  if (d.parkowanie === 'podziemne' && d.garaz > 0 && rodzaj.garaz) {
    const maks = odsun(dzialka, d.maks ? -0.5 : -1.5);
    const przy = (r: number) => bez(przeciecie(odsun(nowe, r), maks), wokol(stoja, 1.5));
    let dol = 0;
    let gora = 80;
    for (let i = 0; i < 18; i++) {
      const r = (dol + gora) / 2;
      if (pole(przy(r)) < d.garaz) dol = r;
      else gora = r;
    }
    const obrys = przy(gora);
    const poziomy = Math.max(1, Math.ceil((d.garaz * d.poziomyGarazu) / Math.max(1, pole(obrys)) - 0.05));
    garaz = { obrys, poziomy };
    const wolne = iloczyn(g.maska(bez(wGranicach, bufory(inne, 1.5), wokol(budynki, 1))), zajete);
    const s = g.prefiks(wolne);
    let naj = Infinity;
    for (const [w, h] of [
      [pol(18), pol(5.5)],
      [pol(5.5), pol(18)],
    ] as const)
      for (let y = 0; y + h <= g.h; y++)
        for (let x = 0; x + w <= g.w; x++) {
          const k = Math.min(
            odDrogi[(y + (h >> 1)) * g.w + x + (w > h ? 1 : w >> 1)] as number,
            odDrogi[(y + (h > w ? 1 : h >> 1)) * g.w + x + (w >> 1)] as number,
          );
          if (k < naj && g.pelny(s, x, y, w, h)) {
            naj = k;
            wjazd = g.prostokat(x, y, w, h);
          }
        }
    if (wjazd) {
      garaz.wjazd = wjazd;
      zaznacz(zajete, wjazd, 0, 1);
      zaznacz(zakazStanowisk, wjazd, 1, 1);
    }
  }

  let naziemne = 0;
  const bezPodjazdu: number[] = [];
  /** Miejsca z wjazdem wprost z ulicy: nie trzeba do nich prowadzić drogi po działce. */
  const wprost = new Set<GrupaMiejsc>();
  /** Do których domów należy grupa miejsc: gdy nie da się do niej dojechać, te domy też odpadają. */
  const przyDomu = new Map<GrupaMiejsc, number>();
  if (rodzaj.ciagly) {
    if (najpierwPlac) {
      postawPlac();
      postawOdpady();
    }
    if (d.parkowanie === 'naziemne') naziemne = postawParking(d.miejsca);
    if (!najpierwPlac) {
      postawPlac();
      postawOdpady();
    }
    if (d.bryly.length > 1 && d.mieszkania > 20) {
      const strefa = bez(
        wGranicach,
        wokol(budynki, WT.REKREACJA_ODLEGLOSC),
        bufory(drogi, WT.REKREACJA_ODLEGLOSC),
        odpady ? odsun([odpady], WT.ODPADY.odPlacuZabaw, false) : [],
      );
      rekreacja = postawProstokat(48, iloczyn(g.maska(strefa), zajete), [1.5, 0.7], (r) =>
        odleglosc(r[0] as Punkt, plac?.[0] ?? srodekZabudowy),
      );
      if (rekreacja) zaznacz(zajete, rekreacja, 0, 1);
      else braki.push('miejsce rekreacyjne (6 m od okien i drogi)');
    }
  } else {
    const dodaj = (grupa: GrupaMiejsc, numer: number) => {
      parkingi.push(grupa);
      przyDomu.set(grupa, numer);
      for (const s of grupa.stanowiska) zaznacz(zajete, s, 0, 1);
      naziemne += grupa.stanowiska.length;
    };
    // Domy: dwa miejsca przed każdym, prosto z jezdni wzdłuż szeregu (§ 16 ust. 6).
    for (const [numer, b] of d.bryly.entries()) {
      const r = ramkaObszaru(R([b.rzut]));
      const n = b.lokale ?? 1;
      const modul = (r.maxX - r.minX) / n;
      const strona = (gora: boolean): GrupaMiejsc => {
        const y0 = gora ? r.maxY + 1 : r.minY - 1 - S.dlugosc;
        const stanowiska = Array.from({ length: n }, (_, i) =>
          [0, 1].map((k) => {
            const x = r.minX + i * modul + modul / 2 + (k - 1) * S.szerokosc;
            return prostokat(x, y0, x + S.szerokosc, y0 + S.dlugosc);
          }),
        ).flat();
        const m0 = gora ? y0 + S.dlugosc : y0 - S.manewrowa;
        return { stanowiska, manewrowa: prostokat(r.minX, m0, r.maxX, m0 + S.manewrowa) };
      };
      const ocena = (q: GrupaMiejsc) => {
        const calosc = [...q.stanowiska, q.manewrowa];
        const w = calosc.reduce((s, p) => s + pole(bez(przeciecie([p], dzialka), budynki)), 0);
        const wszystko = calosc.reduce((s, p) => s + polePierscienia(p), 0);
        const srodek = ramka(q.manewrowa);
        const k = odDrogi[g.indeks({ x: (srodek.minX + srodek.maxX) / 2, y: (srodek.minY + srodek.maxY) / 2 })] ?? 1e6;
        return w / wszystko - Math.min(k, 1e4) * 1e-5;
      };
      const zmieszczone = (q: GrupaMiejsc) =>
        q.stanowiska.filter((s) => pole(bez(przeciecie([s], dzialka), budynki)) > 12.4);
      /** Miejsca tuż przy ulicy: auto wjeżdża wprost z niej, więc droga wewnętrzna jest zbędna. */
      const zUlicy = [true, false].flatMap((gora) => {
        const { stanowiska } = strona(gora);
        const daleko = Math.max(
          ...stanowiska.map((s) => Math.min(...drogi.flatMap((l) => s.map((p) => odlegloscOdLinii(p, l))))),
        );
        if (!(daleko <= WPROST_Z_ULICY)) return [];
        const y = ramka(stanowiska.flat());
        const [doUlicy] = przeciecie(
          [
            gora
              ? prostokat(r.minX, y.minY, r.maxX, y.maxY + WPROST_Z_ULICY)
              : prostokat(r.minX, y.minY - WPROST_Z_ULICY, r.maxX, y.maxY),
          ],
          dzialka,
        );
        const grupa = doUlicy && { stanowiska, manewrowa: doUlicy };
        return grupa && zmieszczone(grupa).length === stanowiska.length ? [grupa] : [];
      })[0];
      if (zUlicy) {
        dodaj(zUlicy, numer);
        wprost.add(zUlicy);
        continue;
      }
      const [gorny, dolny] = [strona(true), strona(false)];
      const q = ocena(gorny) >= ocena(dolny) ? gorny : dolny;
      const mieszcza = zmieszczone(q);
      if (mieszcza.length) {
        dodaj({ ...q, stanowiska: mieszcza }, numer);
      } else {
        // Dom blisko drogi: podjazd 5 × 5 m przed nim albo obok. Od okien własnego domu odległości nie trzeba,
        // a od granicy wystarczy żywopłot (§ 16 ust. 6 i 7).
        const podjazd = postawProstokat(
          25,
          iloczyn(g.maska(bez(wGranicach, wokol(budynki, 0.3), bufory(inne, 0.6))), zajete),
          [1, 2, 0.5],
          (q) => {
            const b = ramka(q);
            const odUlicy = Math.min(...drogi.flatMap((l) => q.map((p) => odlegloscOdLinii(p, l))));
            // Wprost z ulicy albo wzdłuż boku domu, jeśli da się tam dojechać.
            if (odUlicy < 1.6) return odUlicy;
            return odDrogi[g.indeks({ x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 })] ?? Infinity;
          },
        );
        if (podjazd) {
          const q = ramka(podjazd);
          // Obok siebie albo, na wąskim podjeździe, jedno za drugim.
          const [szer, dl] = [q.maxX - q.minX, q.maxY - q.minY];
          const stanowiska =
            Math.abs(szer - dl) < 1.5
              ? [0, 1].map((k) =>
                  prostokat(q.minX + k * S.szerokosc, q.minY, q.minX + (k + 1) * S.szerokosc, q.minY + S.dlugosc),
                )
              : [0, 1].map((k) =>
                  szer > dl
                    ? prostokat(q.minX + k * S.dlugosc, q.minY, q.minX + (k + 1) * S.dlugosc, q.minY + S.szerokosc)
                    : prostokat(q.minX, q.minY + k * S.dlugosc, q.minX + S.szerokosc, q.minY + (k + 1) * S.dlugosc),
                );
          dodaj({ stanowiska, manewrowa: podjazd }, numer);
        } else bezPodjazdu.push(numer);
      }
    }
  }

  // Dojazdy: każda nowa grupa podpina się do najbliższej istniejącej jezdni.
  const osie = osieJazdy();
  if (wjazd) zaznacz(osie, wjazd, 0, 1);
  const cele: { r: Pierscien; grupa?: GrupaMiejsc }[] = [
    ...place.map((r) => ({ r })),
    ...parkingi.map((p) => ({ r: p.manewrowa, grupa: p })),
    ...(wjazd ? [{ r: wjazd }] : []),
  ];
  const jezdnie: Obszar = [];
  const zrodla = new Set(zrodlaJazdy(osie));
  for (const t of cele) {
    if (t.grupa && wprost.has(t.grupa)) continue;
    const { d: dist, skad } = g.odleglosci(zrodla, osie);
    const cel = najblizszePole(dist, t.r);
    if (cel < 0 && place.includes(t.r)) braki.push('dojazd ciężarówek do placu przy dokach');
    if (cel < 0) {
      if (t.grupa) {
        parkingi.splice(parkingi.indexOf(t.grupa), 1);
        naziemne -= t.grupa.stanowiska.length;
        const dom = przyDomu.get(t.grupa);
        if (dom !== undefined && !bezPodjazdu.includes(dom)) bezPodjazdu.push(dom);
      }
      continue;
    }
    const sciezka = g.sciezka(cel, skad, osie);
    if (sciezka.length > 1) {
      jezdnie.push(...otoczLinie(przedluzDoDrogi(sciezka, drogi), 2.5));
      for (let i = cel; i >= 0; i = skad[i] as number) zrodla.add(i);
    }
    const m = ramka(t.r);
    const [x0, y0, x1, y1] = g.zakres(m);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if (osie[y * g.w + x]) zrodla.add(y * g.w + x);
  }
  if (d.parkowanie === 'naziemne' && naziemne < d.miejsca)
    braki.push(`${d.miejsca - naziemne} z ${d.miejsca} miejsc postojowych`);

  const stale: Obszar = [
    ...place,
    ...parkingi.flatMap((p) => [...p.stanowiska, p.manewrowa]),
    ...(wjazd ? [wjazd] : []),
    ...(plac ? [plac] : []),
    ...(odpady ? [odpady] : []),
    ...(rekreacja ? [rekreacja] : []),
  ];
  const jezdnia = jezdnie.length
    ? bez(przeciecie(suma(jezdnie), dzialka), budynki, stale.length ? suma(stale) : [])
    : [];

  // Chodniki od wejść do najbliższej jezdni albo drogi.
  const piesze = g.maska(bez(dzialka, wokol(budynki, 1), bufory(inne, 1)));
  for (const r of [...parkingi.flatMap((p) => p.stanowiska), ...(plac ? [plac] : []), ...(odpady ? [odpady] : [])])
    zaznacz(piesze, r, 0.3, 0);
  const zrodlaPiesze = new Set<number>();
  const mJezdni = jezdnia.length ? g.maska(jezdnia) : new Uint8Array(ile);
  for (let i = 0; i < ile; i++) if (piesze[i] && (przyUlicy[i] || mJezdni[i])) zrodlaPiesze.add(i);
  const chodniki: Obszar = [];
  const { d: dPiesze, skad: skadPiesze } = g.odleglosci(zrodlaPiesze, piesze);
  for (const b of d.bryly) {
    const r = R([b.rzut])[0] as Pierscien;
    const krawedzie = r
      .map((p, i) => ({ a: p, b: r[(i + 1) % r.length] as Punkt }))
      .filter((e) => odleglosc(e.a, e.b) >= 6)
      .sort((p, q) => odleglosc(q.a, q.b) - odleglosc(p.a, p.b))
      .slice(0, 2);
    const klatek = rodzaj.ciagly ? Math.round(liczbaKlatek(polePierscienia(r) / b.glebokosc, d.maks)) : 0;
    const wejscia = krawedzie.map((e) => {
      const L = odleglosc(e.a, e.b);
      const n = { x: (e.b.y - e.a.y) / L, y: -(e.b.x - e.a.x) / L };
      return Array.from({ length: klatek }, (_, i) => {
        const t = (i + 0.5) / klatek;
        return {
          sciana: { x: e.a.x + (e.b.x - e.a.x) * t, y: e.a.y + (e.b.y - e.a.y) * t },
          pole: g.indeks({
            x: e.a.x + (e.b.x - e.a.x) * t + n.x * (1 + c),
            y: e.a.y + (e.b.y - e.a.y) * t + n.y * (1 + c),
          }),
        };
      });
    });
    const koszt = (w: { pole: number }[]) => w.reduce((s, x) => s + (dPiesze[x.pole] as number), 0);
    const najlepsze = wejscia.sort((p, q) => koszt(p) - koszt(q))[0] ?? [];
    for (const w of najlepsze) {
      if (!((dPiesze[w.pole] as number) < Infinity)) continue;
      chodniki.push(...otoczLinie([w.sciana, ...g.sciezka(w.pole, skadPiesze, piesze)], 0.9));
    }
  }
  const dojscia = chodniki.length
    ? bez(przeciecie(suma(chodniki), dzialka), budynki, jezdnia, stale.length ? suma(stale) : [])
    : [];

  // Bilans z tego, co naprawdę narysowane.
  const A = pole(dzialka);
  const twarde = suma([
    ...place,
    ...parkingi.flatMap((p) => [...p.stanowiska, p.manewrowa]),
    ...jezdnia,
    ...dojscia,
    ...(odpady ? [odpady] : []),
    ...(wjazd ? [wjazd] : []),
  ]);
  const twardeNaDzialce = twarde.length ? bez(przeciecie(twarde, dzialka), budynki) : [];
  const nieZielone =
    pole(twardeNaDzialce) +
    (plac ? 0.8 * polePierscienia(plac) : 0) +
    (rekreacja ? 0.7 * polePierscienia(rekreacja) : 0);
  const zabudowa = pole(budynki);
  let zielenGrunt = Math.max(0, A - zabudowa - nieZielone);
  let zielenStrop = 0;
  if (garaz) {
    const poza = roznica(garaz.obrys, nowe);
    const polePoza = pole(poza);
    const twardeNaStropie = twardeNaDzialce.length ? pole(przeciecie(poza, twardeNaDzialce)) : 0;
    const placNaStropie = plac ? 0.8 * pole(przeciecie(poza, [plac])) : 0;
    const zielonyStrop = Math.max(0, polePoza - twardeNaStropie - placNaStropie);
    zielenGrunt = Math.max(0, zielenGrunt - zielonyStrop);
    zielenStrop = zielonyStrop * 0.5;
  }

  const wolneNaDrzewa = bez(
    odsun(dzialka, -1.5),
    wokol(budynki, 3.5),
    twardeNaDzialce.length ? odsun(twardeNaDzialce, 1.4, false) : [],
    plac ? odsun([plac], 1, false) : [],
    rekreacja ? odsun([rekreacja], 0.5, false) : [],
  );
  const Rn = (r: Pierscien) => obrocObszar([r], d.kat)[0] as Pierscien;
  return {
    naziemne,
    braki,
    bezPodjazdu,
    bilans: { zielenGrunt, zielenStrop, zielenDach: 0, utwardzone: pole(twardeNaDzialce), zabudowa },
    teren: {
      parkingi: parkingi.map((p) => ({ stanowiska: p.stanowiska.map(Rn), manewrowa: Rn(p.manewrowa) })),
      dojazdy: obrocObszar(jezdnia, d.kat),
      dojscia: obrocObszar(dojscia, d.kat),
      placZabaw: plac && Rn(plac),
      rekreacja: rekreacja && Rn(rekreacja),
      odpady: odpady && Rn(odpady),
      garaz: garaz && {
        obrys: obrocObszar(garaz.obrys, d.kat),
        poziomy: garaz.poziomy,
        wjazd: garaz.wjazd && Rn(garaz.wjazd),
      },
      drzewa: drzewa(wolneNaDrzewa).map((p) => obroc(p, d.kat)),
    },
  };
}

const odlegloscOdLinii = (p: Punkt, l: Punkt[]): number => {
  let m = Infinity;
  for (let i = 1; i < l.length; i++) m = Math.min(m, odlegloscOdOdcinka(p, l[i - 1] as Punkt, l[i] as Punkt));
  return m;
};

const prostokatZRamki = (p: Punkt[]): Pierscien => {
  const b = ramka(p);
  return prostokat(b.minX, b.minY, b.maxX, b.maxY);
};

/** Ścieżka kończy się na polu przy drodze; dociągamy ją do samej granicy. */
function przedluzDoDrogi(s: Punkt[], drogi: Punkt[][]): Punkt[] {
  const k = s[s.length - 1] as Punkt;
  let naj: Punkt | null = null;
  let m = 6;
  for (const l of drogi)
    for (let i = 1; i < l.length; i++) {
      const a = l[i - 1] as Punkt;
      const b = l[i] as Punkt;
      const L2 = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
      const t = L2 ? Math.max(0, Math.min(1, ((k.x - a.x) * (b.x - a.x) + (k.y - a.y) * (b.y - a.y)) / L2)) : 0;
      const p = { x: a.x + t * (b.x - a.x), y: a.y + t * (b.y - a.y) };
      if (odleglosc(p, k) < m) {
        m = odleglosc(p, k);
        naj = p;
      }
    }
  return naj ? [...s, naj] : s;
}

/** Drzewa w stałych, powtarzalnych miejscach (ten sam wynik przy każdym uruchomieniu). */
function drzewa(o: Obszar, maks = 60): Punkt[] {
  if (o.length === 0) return [];
  const b = ramkaObszaru(o);
  let ziarno = 1337;
  const los = () => {
    ziarno = (ziarno * 1103515245 + 12345) % 2147483648;
    return ziarno / 2147483648;
  };
  const wynik: Punkt[] = [];
  const m = Siatka.dla(o, 20_000);
  const maska = m.maska(o);
  const ile = Math.min(maks, Math.round(pole(o) / 70));
  for (let i = 0; i < ile * 25 && wynik.length < ile; i++) {
    const p = { x: b.minX + los() * (b.maxX - b.minX), y: b.minY + los() * (b.maxY - b.minY) };
    if (!maska[m.indeks(p)] || odlegloscOdBrzegu(p, o) < 0.4) continue;
    if (wynik.some((q) => odleglosc(p, q) < 6)) continue;
    wynik.push(p);
  }
  return wynik;
}
