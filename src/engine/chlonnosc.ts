import type { Dzialka, Sasiedztwo } from '../geo/dzialka.js';
import {
  type Obszar,
  odleglosc,
  odlegloscObszarow,
  odsun,
  type Pierscien,
  type Punkt,
  pole,
  przeciecie,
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
  naddatek,
  odejmijDom,
  type Program,
  policzStan,
  SEGMENT,
  type Stan,
  wysokoscBudynku,
  zielenNaDachu,
} from './bilans.js';
import { DOMYSLNA_LINIA_ZABUDOWY, obszarZabudowy, odsuniecie } from './obszar.js';
import { cofnij } from './pietra.js';
import { MODEL } from './pum.js';
import { OKNO_PARTERU, type PozycjaSlonca, sloncePodczasRownonocy, zbadajSlonce, zbieznoscPuwg } from './slonce.js';
import { zaplanujTeren } from './teren.js';
import type {
  Bryla,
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
import { kierunki, paski, poleUkladu, type Skrzydlo, skroc, ukladyObrzezne } from './uklad.js';
import WZORCE from './wzorce.json' with { type: 'json' };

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
  rynek?: { srednie: number; male: number; opis: string };
}

const pl = (v: number, m = 0) => v.toLocaleString('pl-PL', { minimumFractionDigits: 0, maximumFractionDigits: m });
const proc = (v: number) => `${pl(v * 100, 1)}%`;

const DOMYSLNE_KONDYGNACJE: Record<Zabudowa, number> = {
  wielorodzinna: 4,
  szeregowa: 2,
  blizniacza: 2,
  jednorodzinna: 2,
};

/** Rozstrzyga, skąd bierze się każda liczba: z planu, z przepisu czy z założenia. */
function rozstrzygnij(z: ZapytanieChlonnosci) {
  const u = z.ustalenia;
  const h = z.zalozenia?.wysokoscKondygnacji ?? 3;
  const wielorodzinna = z.zabudowa === 'wielorodzinna';
  const parametry: Parametr[] = [];
  const uwagi: string[] = [];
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
        : dodaj('Powierzchnia biologicznie czynna', 0.4, 'min. 40%', 'założenie');

  const wysokosci = { wysokoscKondygnacji: h, maks: false };
  let kondygnacje: number;
  let wysokosc: number;
  if (u.wysokosc !== undefined || u.kondygnacje !== undefined) {
    const zWysokosci = u.wysokosc !== undefined ? kondygnacjeZWysokosci(u.wysokosc, wysokosci) : Infinity;
    kondygnacje = Math.min(zWysokosci, u.kondygnacje ?? Infinity);
    wysokosc = u.wysokosc ?? wysokoscBudynku(kondygnacje, wysokosci);
    if (u.wysokosc !== undefined) dodaj('Wysokość zabudowy', u.wysokosc, `maks. ${pl(u.wysokosc, 1)} m`, 'plan');
    if (u.kondygnacje !== undefined) dodaj('Kondygnacje', u.kondygnacje, `maks. ${u.kondygnacje}`, 'plan');
  } else {
    kondygnacje = DOMYSLNE_KONDYGNACJE[z.zabudowa];
    wysokosc = wysokoscBudynku(kondygnacje, wysokosci);
    dodaj('Kondygnacje', kondygnacje, `${kondygnacje}`, 'założenie');
    uwagi.push(`Nie podano wysokości. Przyjęto ${kondygnacje} kondygnacje.`);
  }

  let miejscNaMieszkanie = 0;
  let miejscNa100m2 = 0;
  if (u.miejscNa100m2 !== undefined)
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
    miejscNa100m2Uslug: u.miejscNa100m2Uslug ?? 3,
    minDzialka: u.minDzialka ?? 0,
  };
  const program: Program = {
    zabudowa: z.zabudowa,
    srednieMieszkanie,
    wysokoscKondygnacji: h,
    parterUslugowy: !!z.zalozenia?.parterUslugowy,
    maks: false,
  };
  return { limity, program, parametry, uwagi };
}

/** Długość i głębokość rzutu [m]. Szereg podajemy w największej dopuszczanej długości (8 segmentów). */
const RZUTY_DOMOW: Record<Zabudowa, [number, number][]> = {
  wielorodzinna: [],
  szeregowa: [[8 * SEGMENT, 11]],
  blizniacza: [
    [15, 11],
    [18, 10],
  ],
  jednorodzinna: [
    [9, 9],
    [11, 10],
    [14, 11],
  ],
};

interface Uklad {
  skrzydla: Skrzydlo[];
  /** Czy układ zachowuje odległości z § 12 od sąsiednich budynków. */
  ostrozny: boolean;
}
type Uklady = Map<number, Uklad[]>;

/** Wszystkie sensowne układy dla danej liczby kondygnacji, zanim zadziałają limity planu. */
function generujUklady(z: ZapytanieChlonnosci, n: number, wysokosc: number, maks = false): Uklad[] {
  const u = z.ustalenia;
  const wielorodzinny = z.zabudowa === 'wielorodzinna';
  const warunki = { kondygnacje: n, wielorodzinny, liniaZabudowy: u.liniaZabudowy, przyDrodze: maks };
  const pelny = obszarZabudowy(z.dzialka, warunki, z.otoczenie);
  if (pole(pelny) < 60) return [];
  const slepySzczyt = maks ? obszarZabudowy(z.dzialka, { ...warunki, slepa: true }, z.otoczenie) : undefined;
  const srodm = u.srodmiejska ? 0.5 : 1;
  const wymagana = Math.min(WT.PRZESLANIANIE.maksOdleglosc, wysokosc - OKNO_PARTERU) * srodm;
  // Wariant ostrożny zachowuje § 12 w obie strony: my nie zasłaniamy okien sąsiada, a jego budynek nie zasłania naszych.
  const strefySasiadow = z.otoczenie.budynki.flatMap((s) => {
    const dlaNas = Math.min(WT.PRZESLANIANIE.maksOdleglosc, s.wysokosc - OKNO_PARTERU) * srodm;
    const m = Math.max(dlaNas, s.mieszkalny ? wymagana : 0);
    return m > WT.POZAR.miedzyBudynkami ? odsun(s.rzut, m, false) : [];
  });
  const ostrozny = strefySasiadow.length ? roznica(pelny, suma(strefySasiadow)) : pelny;
  const obszary = strefySasiadow.length && pole(ostrozny) > 60 ? [ostrozny, pelny] : [pelny];

  const minOdstep = Math.max(WT.POZAR.miedzyBudynkami, wymagana);
  // Najciaśniej, jak pozwala § 12, oraz luźniej: przy 1,3 wysokości słońce ma elewacja południowa, przy 2,2 także boczne.
  const odstepy = wielorodzinny ? [minOdstep, 1.3 * minOdstep, 2.2 * minOdstep] : [0];
  const katy = kierunki(z.dzialka.obrys, 3).flatMap((k) => [k, k + Math.PI / 2]);
  const wynik: Uklad[] = [];
  const typy = wielorodzinny
    ? [
        // Trakty z 10–90% polskich bloków; wariant maksymalny sięga po głębsze, korytarzowe.
        ...(maks ? [13.5, 15, 16.5, 18] : [12, 13.5, 15]).flatMap((glebokosc) =>
          odstepy.map((odstep) => ({ glebokosc, odstep, szczyt: 8, min: 14, max: 66, modul: undefined })),
        ),
        ...(n >= 5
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
    : RZUTY_DOMOW[z.zabudowa].map(([dl, glebokosc]) => ({
        glebokosc,
        odstep: z.zabudowa === 'szeregowa' ? 19 : 17,
        szczyt: 8,
        min: z.zabudowa === 'szeregowa' ? MIN_DLUGOSC.szeregowa : dl,
        max: dl,
        modul: z.zabudowa === 'szeregowa' ? SEGMENT : dl,
      }));
  // Na małej działce różne odstępy dają ten sam pojedynczy budynek, więc powtórki odrzucamy.
  const widziane = new Set<string>();
  const dodaj = (skrzydla: Skrzydlo[], ostrozny: boolean) => {
    const klucz = skrzydla
      .map((s) => [s.x, s.y, s.dlugosc].map((v) => Math.round(v * 2)).join() + Math.round(s.kat * 90) + s.glebokosc)
      .join('|');
    if (widziane.has(klucz)) return;
    widziane.add(klucz);
    wynik.push({ skrzydla, ostrozny });
    // To samo trzymane z drugiego końca: po skróceniu wolny teren zostaje po innej stronie.
    wynik.push({ skrzydla: skrzydla.map((q) => ({ ...q, kotwica: 1 as const })), ostrozny });
  };
  for (const [i, obszar] of obszary.entries()) {
    const ostrozny = strefySasiadow.length > 0 && i === 0 && obszary.length === 2;
    for (const t of typy) {
      for (const kat of katy) {
        const krok = Math.max(1.5, (t.glebokosc + t.odstep) / 10);
        const kandydaci: { s: Skrzydlo[]; p: number }[] = [];
        for (let przesuniecie = 0.01; przesuniecie < t.glebokosc + t.odstep; przesuniecie += krok) {
          const s = paski(obszar, {
            kat,
            glebokosc: t.glebokosc,
            odstep: t.odstep,
            odstepSzczytow: t.szczyt,
            minDlugosc: t.min,
            maxDlugosc: t.max,
            modul: t.modul,
            przesuniecie,
            kotwica: 0,
            slepySzczyt,
          });
          if (s.length) kandydaci.push({ s, p: s.reduce((a, q) => a + q.dlugosc * q.glebokosc, 0) });
        }
        kandydaci.sort((a, b) => b.p - a.p);
        for (const k of kandydaci.slice(0, 2)) dodaj(k.s, ostrozny);
      }
      if (wielorodzinny && t.glebokosc < 20 && t.odstep === minOdstep)
        wynik.push(...ukladyObrzezne(obszar, t.glebokosc, 18, t.odstep).map((skrzydla) => ({ skrzydla, ostrozny })));
    }
  }
  return wynik;
}

interface Kandydat {
  uklad: Skrzydlo[];
  ostrozny: boolean;
  stan: Stan;
  ogranicza: Ograniczenie | null;
  parkowanie: Parkowanie;
  /** Powierzchnia działki pod blok; 0 dla domów, których nie oceniamy pod względem typowości. */
  dzialka: number;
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
      if (w && w.stan.mieszkania > 0)
        wynik.push({
          uklad: uklad.skrzydla,
          ostrozny: uklad.ostrozny,
          ...w,
          parkowanie,
          dzialka: pr.zabudowa === 'wielorodzinna' ? l.powierzchniaDzialki : 0,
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
const wartoscSzybka = (k: Kandydat) =>
  k.stan.powierzchnie.pum *
  (k.dzialka
    ? typowosc(
        k.stan.rzuty.map((r) => pole(r)),
        k.dzialka,
      )
    : 1);

interface Kontekst {
  z: ZapytanieChlonnosci;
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

/**
 * Rysuje teren i bada słońce. Gdy parking albo zieleń się nie mieszczą, skraca budynki. W trybie dokładnym
 * szuka potem największej długości, która jeszcze się mieści, żeby nie oddać za dużo.
 */
function dopracuj(k: Kandydat, x: Kontekst, nazwa: string, dokladnie = false): Dopracowany {
  const { z, limity: l, program: pr } = x;
  const wielorodzinna = pr.zabudowa === 'wielorodzinna';
  const A = l.powierzchniaDzialki;

  const narysuj = (stan: Stan) => {
    const h = wysokoscBudynku(stan.kondygnacje, pr);
    const glebokosc = stan.skrzydla[0]?.glebokosc ?? 12;
    const { cokol } = naddatek(pr.maks);
    const zGora = wielorodzinna && !pr.maks && stan.kondygnacje >= MODEL.cofnietaOd;
    const bryly: Bryla[] = stan.rzuty.map((r) => ({
      rzut: r[0] as Pierscien,
      kondygnacje: stan.kondygnacje,
      wysokosc: h,
      glebokosc,
      lokale: liczbaDomow(pr.zabudowa, pole(r) / glebokosc),
      cokol,
      wysokoscKondygnacji: pr.wysokoscKondygnacji,
      cofnieta: zGora ? cofnij(r) : undefined,
    }));
    const teren = zaplanujTeren({
      dzialka: z.dzialka,
      zabudowa: pr.zabudowa,
      bryly,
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
      zaMaloMiejsc: wielorodzinna && k.parkowanie === 'naziemne' && teren.naziemne < stan.miejsca,
      zaMaloZieleni: zielen < l.zielen - 0.003,
    };
  };
  type Rysunek = ReturnType<typeof narysuj>;
  const pasuje = (r: Rysunek) => !r.zaMaloMiejsc && !r.zaMaloZieleni;
  /** Ten sam układ skrócony do ułamka `f` długości. */
  const skrocony = (f: number): Stan | null => {
    const s = skroc(k.stan.skrzydla, f, MIN_DLUGOSC.wielorodzinna);
    const st = s.length ? policzStan(s, k.stan.kondygnacje, l, pr, k.parkowanie) : null;
    return st && st.mieszkania > 0 ? st : null;
  };

  let r = narysuj(k.stan);
  const bezStrat = pasuje(r);
  let ogranicza = k.ogranicza;
  let f = 1;
  let zaDuzo = 1;
  for (let proba = 0; !pasuje(r) && proba < 11; proba++) {
    ogranicza = r.zaMaloMiejsc ? 'miejsca postojowe na terenie' : 'zieleń i parking';
    const skala = r.zaMaloMiejsc
      ? Math.max(A < 5000 ? 0.86 : 0.7, Math.min(0.96, (r.teren.naziemne + 1) / r.stan.miejsca))
      : Math.max(0.85, 1 - (l.zielen - r.zielen) * 1.4);
    let nowy: Stan | null;
    if (wielorodzinna) {
      zaDuzo = f;
      f *= skala;
      nowy = skrocony(f);
    } else {
      const mniej = odejmijDom(r.stan.skrzydla, pr.zabudowa);
      nowy = mniej.length ? policzStan(mniej, r.stan.kondygnacje, l, pr, k.parkowanie) : null;
    }
    // Gdy budynku nie da się już skrócić, zostaje odjęcie kondygnacji.
    if (!nowy && r.stan.kondygnacje > 1)
      nowy = policzStan(r.stan.skrzydla, r.stan.kondygnacje - 1, l, pr, k.parkowanie);
    if (!nowy || nowy.mieszkania < 1) break;
    r = narysuj(nowy);
  }
  if (dokladnie && wielorodzinna && !bezStrat && pasuje(r) && r.stan.kondygnacje === k.stan.kondygnacje)
    for (let i = 0; i < 4 && zaDuzo - f > 0.015; i++) {
      const proba = (f + zaDuzo) / 2;
      const st = skrocony(proba);
      const lepszy = st && st.powierzchnie.pum > r.stan.powierzchnie.pum ? narysuj(st) : null;
      if (lepszy && pasuje(lepszy)) {
        r = lepszy;
        f = proba;
      } else zaDuzo = proba;
    }
  const { stan, teren, zielen } = r;
  const bryly = teren.bilans.zielenDach > 0 ? r.bryly.map((b) => ({ ...b, zielonyDach: true })) : r.bryly;

  const slonce = zbadajSlonce(bryly, z.otoczenie.budynki, x.slonce, !!z.ustalenia.srodmiejska);
  const p = stan.powierzchnie;
  const podziemne = wielorodzinna && k.parkowanie === 'podziemne' ? stan.miejsca : 0;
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
    intensywnosc: p.calkowita / A,
    udzialZabudowy: p.zabudowy / A,
    ogranicza: ogranicza ?? coOgranicza(p.calkowita / A / l.intensywnosc, p.zabudowy / A / l.zabudowa, stan, l),
    teren: teren.teren,
    slonce,
    kontrole: [],
  };
  w.kontrole = kontrole(w, x, teren.braki, slonce);
  const zle = w.kontrole.filter((c) => c.status === 'niespełnione').length;
  const ocena =
    p.pum *
    (wielorodzinna
      ? typowosc(
          bryly.map((b) => pole([b.rzut])),
          A,
        )
      : 1) *
    (0.75 + 0.25 * Math.min(1, slonce.udzial / 0.7)) *
    0.93 ** teren.braki.length *
    // Niezgodność z przepisem przekreśla wariant, chyba że zgodny byłby o połowę mniejszy.
    0.6 ** zle *
    (1 - 0.3 * Math.min(1, slonce.przeslonieteUdzial * 2));
  return { ...w, ocena, bezStrat };
}

/** Układ zmieścił się bez skracania: wskazujemy limit wykorzystany prawie w całości albo geometrię. */
function coOgranicza(intensywnosc: number, zabudowa: number, stan: Stan, l: Limity): Ograniczenie {
  if (intensywnosc > 0.95) return 'intensywność zabudowy';
  if (zabudowa > 0.95) return 'powierzchnia zabudowy';
  if (stan.zielen - l.zielen < 0.02) return 'zieleń i parking';
  return stan.kondygnacje >= l.kondygnacje ? 'wysokość' : 'odległości od granic i sąsiadów';
}

function kontrole(w: Wariant, x: Kontekst, braki: string[], s: ReturnType<typeof zbadajSlonce>): Kontrola[] {
  const { z, limity: l } = x;
  const wielorodzinny = z.zabudowa === 'wielorodzinna';
  const n = w.bryly[0]?.kondygnacje ?? 1;
  const h = w.bryly[0]?.wysokosc ?? 0;
  const k: Kontrola[] = [];
  const dodaj = (nazwa: string, ok: boolean | 'uwaga', opis: string, podstawa: string) =>
    k.push({ nazwa, status: ok === 'uwaga' ? 'uwaga' : ok ? 'spełnione' : 'niespełnione', opis, podstawa });

  if (l.intensywnosc < Infinity)
    dodaj(
      'Intensywność',
      w.intensywnosc <= l.intensywnosc + 0.005,
      `${pl(w.intensywnosc, 2)} z ${pl(l.intensywnosc, 2)}`,
      'plan',
    );
  if (l.zabudowa < Infinity)
    dodaj(
      'Powierzchnia zabudowy',
      w.udzialZabudowy <= l.zabudowa + 0.002,
      `${proc(w.udzialZabudowy)} z ${proc(l.zabudowa)}`,
      'plan',
    );
  dodaj(
    'Zieleń',
    w.zielen >= l.zielen - 0.004,
    `${proc(w.zielen)} przy wymaganych ${proc(l.zielen)}`,
    z.ustalenia.zielen !== undefined ? 'plan' : WT.PODSTAWY.zielen,
  );
  dodaj('Wysokość', h <= l.wysokosc + 0.01, `${pl(h, 1)} m, ${n} kond.`, 'plan');

  const obrysy: Obszar = w.bryly.map((b) => b.rzut);
  let najgorszy = { zapas: Infinity, bok: '', jest: 0, ma: 0 };
  for (const b of z.dzialka.boki) {
    const warunki = {
      kondygnacje: n,
      wielorodzinny,
      liniaZabudowy: z.ustalenia.liniaZabudowy,
      przyDrodze: x.program.maks,
    };
    const zOknami = odsuniecie(b, warunki).metry;
    const bez = x.program.maks ? odsuniecie(b, { ...warunki, slepa: true }).metry : zOknami;
    for (const q of w.bryly) {
      for (const [i, p] of q.rzut.entries()) {
        const k = q.rzut[(i + 1) % q.rzut.length] as Punkt;
        // Mniejsza odległość należy się tylko szczytom bez okien i ścianom, które nie są zwrócone w stronę tego boku.
        const ma = bez < zOknami && (szczyt(q, p, k) || !zwrocona(p, k, b.punkty)) ? bez : zOknami;
        const jest = odlegloscDoLinii([[p, k, k]], b.punkty);
        if (jest - ma < najgorszy.zapas) najgorszy = { zapas: jest - ma, bok: b.id, jest, ma };
      }
    }
  }
  dodaj(
    'Odległość od granic',
    najgorszy.zapas > -0.02,
    `najbliżej bok ${najgorszy.bok}: ${pl(najgorszy.jest, 1)} m (min. ${pl(najgorszy.ma, 1)} m)`,
    WT.PODSTAWY.granica,
  );
  if (z.otoczenie.budynki.length) {
    const d = Math.min(...z.otoczenie.budynki.map((q) => odlegloscObszarow(obrysy, q.rzut)));
    dodaj(
      'Odległość pożarowa od sąsiadów',
      d >= WT.POZAR.miedzyBudynkami - 0.02,
      `${pl(d, 1)} m (min. 8 m)`,
      WT.PODSTAWY.pozar,
    );
  }

  const g = w.stanowiska;
  if (wielorodzinny || g.wymagane)
    dodaj(
      'Miejsca postojowe',
      g.naziemne + g.podziemne >= g.wymagane,
      g.podziemne
        ? `${g.podziemne} w garażu (${w.teren.garaz?.poziomy ?? 1} poz.)`
        : `${g.naziemne} z ${g.wymagane} zmieszczone na terenie`,
      z.ustalenia.miejscNaMieszkanie !== undefined || z.ustalenia.miejscNa100m2 !== undefined ? 'plan' : 'założenie',
    );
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
  if (wielorodzinny && !w.teren.odpady)
    dodaj('Odpady', 'uwaga', 'brak miejsca 10 m od okien; śmietnik trzeba umieścić w budynku', WT.PODSTAWY.odpady);

  // W głębokim trakcie z korytarzem mieszkania są jednostronne, więc słabej strony nie da się ratować przewietrzaniem.
  const jednostronne = wielorodzinny && (w.bryly[0]?.glebokosc ?? 0) > 15.5 && (w.bryly[0]?.glebokosc ?? 0) < 20;
  dodaj(
    'Nasłonecznienie mieszkań',
    s.udzial >= 0.85 ? true : s.udzial >= (jednostronne ? 0.7 : 0.4) ? 'uwaga' : false,
    `${proc(s.udzial)} okien ma ${pl(s.wymaganeGodziny, 1)} h słońca w równonoc${
      s.slabeStrony.length ? `; od strony: ${s.slabeStrony.join(', ')} potrzebne mieszkania na dwie strony` : ''
    }`,
    WT.PODSTAWY.naslonecznienie,
  );
  if (s.przeslonieteUdzial > 0.02)
    dodaj(
      'Przesłanianie własnych okien',
      s.przeslonieteUdzial < 0.15 ? 'uwaga' : false,
      `${proc(s.przeslonieteUdzial)} elewacji parteru bez wolnego kąta 60°`,
      WT.PODSTAWY.przeslanianie,
    );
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
  if (wielorodzinny && WT.czyWinda(n))
    dodaj('Winda', true, 'wymagana od 3 kondygnacji, uwzględniona w PUM', WT.PODSTAWY.winda);
  return k;
}

/** Krótszy bok prostokątnego budynku: w wariancie maksymalnym ściana bez okien. */
const szczyt = (b: Bryla, p: Punkt, k: Punkt): boolean =>
  b.rzut.length === 4 && odleglosc(p, k) <= b.glebokosc + 0.1 && pole([b.rzut]) / b.glebokosc > b.glebokosc + 1;

/** Czy ściana p–k patrzy w stronę boku działki (kąt między nimi poniżej 45°). */
function zwrocona(p: Punkt, k: Punkt, linia: Punkt[]): boolean {
  const L = odleglosc(p, k) || 1;
  for (let i = 1; i < linia.length; i++) {
    const a = linia[i - 1] as Punkt;
    const b = linia[i] as Punkt;
    const M = odleglosc(a, b);
    if (M > 0.5 && Math.abs((k.x - p.x) * (b.x - a.x) + (k.y - p.y) * (b.y - a.y)) / (L * M) > Math.SQRT1_2)
      return true;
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
    kandydaci(u, m, pr, baza.parkowanie, n)[0]?.stan.powierzchnie.pum ?? 0;
  const start = najlepszy(l);
  const wynik: Dzwignia[] = [];
  const sprawdz = (zmiana: string, m: Limity, u?: Uklady, n?: number) => {
    const zysk = najlepszy(m, u, n) - start;
    if (zysk > start * 0.01) wynik.push({ zmiana, pum: Math.round(zysk) });
  };
  if (l.intensywnosc < Infinity)
    sprawdz(`intensywność ${pl(l.intensywnosc, 2)} → ${pl(l.intensywnosc + 0.2, 2)}`, {
      ...l,
      intensywnosc: l.intensywnosc + 0.2,
    });
  if (l.zabudowa < Infinity)
    sprawdz(`powierzchnia zabudowy ${proc(l.zabudowa)} → ${proc(l.zabudowa + 0.05)}`, {
      ...l,
      zabudowa: l.zabudowa + 0.05,
    });
  if (l.zielen > 0.1) sprawdz(`zieleń ${proc(l.zielen)} → ${proc(l.zielen - 0.05)}`, { ...l, zielen: l.zielen - 0.05 });
  if (l.miejscNaMieszkanie >= 0.75)
    sprawdz(`parking ${pl(l.miejscNaMieszkanie, 2)} → ${pl(l.miejscNaMieszkanie - 0.25, 2)} miejsca na mieszkanie`, {
      ...l,
      miejscNaMieszkanie: l.miejscNaMieszkanie - 0.25,
    });
  const wyzej = l.kondygnacje + 1;
  sprawdz(
    'jedna kondygnacja więcej',
    { ...l, kondygnacje: wyzej },
    new Map([...uklady, [wyzej, dolicz(wyzej)]]),
    wyzej,
  );
  return wynik.sort((a, b) => b.pum - a.pum).slice(0, 4);
}

export function policzChlonnosc(z: ZapytanieChlonnosci): Chlonnosc {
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
  const uloz = (n: number) => generujUklady(z, n, wysokoscBudynku(n, program));
  const uklady: Uklady = new Map(doSprawdzenia(limity.kondygnacje).map((n) => [n, uloz(n)]));

  const wybor = z.zalozenia?.parkowanie ?? 'auto';
  const strategie: { p: Parkowanie; n: number; nazwa: string }[] = [];
  if (wielorodzinna) {
    if (wybor !== 'naziemne') strategie.push({ p: 'podziemne', n: limity.kondygnacje, nazwa: 'Garaż podziemny' });
    if (wybor !== 'podziemne') strategie.push({ p: 'naziemne', n: limity.kondygnacje, nazwa: 'Parking na terenie' });
    if (limity.kondygnacje > 4)
      strategie.push({
        p: wybor === 'naziemne' ? 'naziemne' : 'podziemne',
        n: 4,
        nazwa: 'Do 4 kondygnacji',
      });
  } else strategie.push({ p: 'naziemne', n: limity.kondygnacje, nazwa: 'Układ domów' });

  const warianty: Dopracowany[] = [];
  let glowny: Kandydat | null = null;
  for (const s of strategie) {
    const lista = kandydaci(uklady, limity, program, s.p, s.n);
    const pierwszy = lista[0];
    if (!pierwszy) continue;
    if (!glowny || pierwszy.stan.powierzchnie.pum > glowny.stan.powierzchnie.pum) glowny = pierwszy;
    let naj: Dopracowany | null = null;
    let najKandydat: Kandydat | null = null;
    const pelne = new Set<string>();
    // Na wielu hektarach każdy rysunek trwa dłużej, a układy różnią się coraz mniej.
    for (const k of roznorodne(lista, limity.powierzchniaDzialki > 20_000 ? 5 : 9)) {
      // Rysunek terenu i słońce mogą wynik tylko obniżyć, więc słabszych kandydatów nie trzeba już liczyć.
      if (naj && wartoscSzybka(k) <= naj.ocena) continue;
      if (pelne.has(rodzajUkladu(k))) continue;
      const w = dopracuj(k, x, s.nazwa);
      if (w.bezStrat) pelne.add(rodzajUkladu(k));
      // Wariant, który nie mieści parkingu albo zieleni, nie jest wariantem. Zostaje informacja, że się nie da.
      if (niemozliwy(w)) continue;
      if (!naj || w.ocena > naj.ocena) [naj, najKandydat] = [w, k];
    }
    if (naj && najKandydat && !naj.bezStrat) {
      const dokladny = dopracuj(najKandydat, x, s.nazwa, true);
      if (!niemozliwy(dokladny) && dokladny.ocena > naj.ocena) naj = dokladny;
    }
    if (!naj) uwagi.push(`Wariant „${s.nazwa}” nie mieści się na działce przy tych wskaźnikach.`);
    if (naj && !warianty.some((w) => Math.abs(w.powierzchnie.pum - naj.powierzchnie.pum) < 1 && w.nazwa !== naj.nazwa))
      warianty.push(naj);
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
  const warunki = { kondygnacje: n, wielorodzinny: wielorodzinna, liniaZabudowy: z.ustalenia.liniaZabudowy };
  if (!z.dzialka.boki.some((b) => b.sasiedztwo === 'droga'))
    uwagi.push('Nie rozpoznano boku od strony drogi. Wjazd narysowano od boku A; wskaż właściwy bok, jeśli jest inny.');
  if (z.otoczenie.budynki.some((b) => b.wysokoscZ === 'szacunek'))
    uwagi.push('Wysokości części sąsiednich budynków są szacowane, więc cień i przesłanianie to przybliżenie.');
  if (!warianty.length)
    uwagi.push(
      'Przy tych ustaleniach i odległościach nie mieści się żaden budynek tego typu. Sprawdź inny rodzaj zabudowy.',
    );

  return {
    dzialka: z.dzialka,
    zabudowa: z.zabudowa,
    parametry,
    obszarZabudowy: obszarZabudowy(z.dzialka, warunki, z.otoczenie),
    odsuniecia: z.dzialka.boki.map((b) => ({ bok: b.id, ...odsuniecie(b, warunki) })),
    warianty: warianty.map(({ ocena: _, bezStrat: __, ...w }) => w),
    dzwignie: glowny ? policzDzwignie(uklady, x, glowny, uloz) : [],
    uwagi,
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
      .map((n) => [n, generujUklady(z, n, wysokoscBudynku(n, { ...wysokosci }), true)]),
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

const niemozliwy = (w: Wariant) =>
  w.kontrole.some((c) => c.status === 'niespełnione' && ['Miejsca postojowe', 'Zieleń'].includes(c.nazwa));

/** Cechy, po których odróżniamy układy; lustrzane odbicia mają ten sam rodzaj. */
const rodzajUkladu = (k: Kandydat): string =>
  [
    k.stan.kondygnacje,
    k.stan.rzuty.length,
    k.stan.skrzydla.length,
    zaokr((k.stan.skrzydla[0]?.kat ?? 0) * 6),
    k.uklad[0]?.glebokosc,
    k.ostrozny,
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
