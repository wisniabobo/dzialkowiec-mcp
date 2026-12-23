import type { Dzialka } from '../geo/dzialka.js';
import {
  type Obszar,
  odlegloscObszarow,
  odsun,
  type Pierscien,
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
  odejmijDom,
  type Program,
  policzStan,
  SEGMENT,
  type Stan,
  wysokoscBudynku,
} from './bilans.js';
import { obszarZabudowy, odsuniecie } from './obszar.js';
import { OKNO_PARTERU, type PozycjaSlonca, sloncePodczasRownonocy, zbadajSlonce, zbieznoscPuwg } from './slonce.js';
import { zaplanujTeren } from './teren.js';
import type {
  Bryla,
  Chlonnosc,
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

export interface ZapytanieChlonnosci {
  dzialka: Dzialka;
  zabudowa: Zabudowa;
  ustalenia: Ustalenia;
  zalozenia?: Partial<Omit<Zalozenia, 'zabudowa'>>;
  otoczenie: Otoczenie;
  /** Położenie geograficzne działki [°], potrzebne do obliczeń słońca. */
  szerokosc: number;
  dlugosc: number;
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

  let kondygnacje: number;
  let wysokosc: number;
  if (u.wysokosc !== undefined || u.kondygnacje !== undefined) {
    const zWysokosci = u.wysokosc !== undefined ? kondygnacjeZWysokosci(u.wysokosc, h) : Infinity;
    kondygnacje = Math.min(zWysokosci, u.kondygnacje ?? Infinity);
    wysokosc = u.wysokosc ?? wysokoscBudynku(kondygnacje, h);
    if (u.wysokosc !== undefined) dodaj('Wysokość zabudowy', u.wysokosc, `maks. ${pl(u.wysokosc, 1)} m`, 'plan');
    if (u.kondygnacje !== undefined) dodaj('Kondygnacje', u.kondygnacje, `maks. ${u.kondygnacje}`, 'plan');
  } else {
    kondygnacje = DOMYSLNE_KONDYGNACJE[z.zabudowa];
    wysokosc = wysokoscBudynku(kondygnacje, h);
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

  const srednieMieszkanie = z.zalozenia?.srednieMieszkanie ?? 50;
  if (wielorodzinna) dodaj('Średnie mieszkanie', srednieMieszkanie, `${pl(srednieMieszkanie)} m²`, 'założenie');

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
function generujUklady(z: ZapytanieChlonnosci, n: number, wysokosc: number): Uklad[] {
  const u = z.ustalenia;
  const wielorodzinny = z.zabudowa === 'wielorodzinna';
  const pelny = obszarZabudowy(
    z.dzialka,
    { kondygnacje: n, wielorodzinny, liniaZabudowy: u.liniaZabudowy },
    z.otoczenie,
  );
  if (pole(pelny) < 60) return [];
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

  const odstep = Math.max(WT.POZAR.miedzyBudynkami, wymagana);
  const katy = kierunki(z.dzialka.obrys, 3).flatMap((k) => [k, k + Math.PI / 2]);
  const wynik: Uklad[] = [];
  const typy = wielorodzinny
    ? [
        ...[12, 13.5, 15].map((glebokosc) => ({ glebokosc, odstep, szczyt: 8, min: 14, max: 66, modul: undefined })),
        ...(n >= 5
          ? [{ glebokosc: 20, odstep, szczyt: Math.max(12, odstep * 0.7), min: 18, max: 26, modul: undefined }]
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
          });
          if (s.length) kandydaci.push({ s, p: s.reduce((a, q) => a + q.dlugosc * q.glebokosc, 0) });
        }
        kandydaci.sort((a, b) => b.p - a.p);
        for (const k of kandydaci.slice(0, 2)) {
          wynik.push({ skrzydla: k.s, ostrozny });
          // To samo trzymane z drugiego końca: po skróceniu wolny teren zostaje po innej stronie.
          wynik.push({ skrzydla: k.s.map((q) => ({ ...q, kotwica: 1 as const })), ostrozny });
        }
      }
      if (wielorodzinny && t.glebokosc < 20)
        wynik.push(...ukladyObrzezne(obszar, t.glebokosc, 18, odstep).map((skrzydla) => ({ skrzydla, ostrozny })));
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
      if (w && w.stan.mieszkania > 0) wynik.push({ uklad: uklad.skrzydla, ostrozny: uklad.ostrozny, ...w, parkowanie });
    }
  }
  return wynik.sort((a, b) => wartoscSzybka(b) - wartoscSzybka(a));
}

/** Przy zbliżonym PUM lepszy jest układ prostszy: mniej budynków. */
const wartoscSzybka = (k: Kandydat) => k.stan.powierzchnie.pum * (1 - 0.012 * (k.stan.rzuty.length - 1));

interface Kontekst {
  z: ZapytanieChlonnosci;
  limity: Limity;
  program: Program;
  slonce: PozycjaSlonca[];
  sloncePlacu: PozycjaSlonca[];
}

/** Rysuje teren i bada słońce. Gdy coś się nie mieści, skraca budynki i próbuje ponownie. */
function dopracuj(k: Kandydat, x: Kontekst, nazwa: string): Wariant & { ocena: number } {
  const { z, limity: l, program: pr } = x;
  const wielorodzinna = pr.zabudowa === 'wielorodzinna';
  const A = l.powierzchniaDzialki;
  let stan = k.stan;
  let ogranicza = k.ogranicza;
  let teren: ReturnType<typeof zaplanujTeren>;
  let bryly: Bryla[];
  for (let proba = 0; ; proba++) {
    const h = wysokoscBudynku(stan.kondygnacje, pr.wysokoscKondygnacji);
    const glebokosc = stan.skrzydla[0]?.glebokosc ?? 12;
    bryly = stan.rzuty.map((r) => ({
      rzut: r[0] as Pierscien,
      kondygnacje: stan.kondygnacje,
      wysokosc: h,
      glebokosc,
      lokale: liczbaDomow(pr.zabudowa, pole(r) / glebokosc),
    }));
    teren = zaplanujTeren({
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
    });
    const zielen = (teren.bilans.zielenGrunt + teren.bilans.zielenStrop) / A;
    const zaMaloMiejsc = wielorodzinna && k.parkowanie === 'naziemne' && teren.naziemne < stan.miejsca;
    const zaMaloZieleni = zielen < l.zielen - 0.003;
    if ((!zaMaloMiejsc && !zaMaloZieleni) || proba >= 11) break;
    const skala = zaMaloMiejsc
      ? Math.max(0.8, Math.min(0.96, (teren.naziemne + 1) / stan.miejsca))
      : Math.max(0.85, 1 - (l.zielen - zielen) * 1.4);
    const krotsze = wielorodzinna
      ? skroc(stan.skrzydla, skala, MIN_DLUGOSC.wielorodzinna)
      : odejmijDom(stan.skrzydla, pr.zabudowa);
    // Gdy budynku nie da się już skrócić, zostaje odjęcie kondygnacji.
    const nowy = krotsze.length
      ? policzStan(krotsze, stan.kondygnacje, l, pr, k.parkowanie)
      : stan.kondygnacje > 1
        ? policzStan(stan.skrzydla, stan.kondygnacje - 1, l, pr, k.parkowanie)
        : null;
    if (!nowy || nowy.mieszkania < 1) break;
    stan = nowy;
    ogranicza = zaMaloMiejsc ? 'miejsca postojowe na terenie' : 'zieleń i parking';
  }

  const slonce = zbadajSlonce(bryly, z.otoczenie.budynki, x.slonce, !!z.ustalenia.srodmiejska);
  const zielen = (teren.bilans.zielenGrunt + teren.bilans.zielenStrop) / A;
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
    (0.75 + 0.25 * Math.min(1, slonce.udzial / 0.7)) *
    0.93 ** teren.braki.length *
    // Niezgodność z przepisem przekreśla wariant, chyba że zgodny byłby o połowę mniejszy.
    0.6 ** zle *
    (1 - 0.3 * Math.min(1, slonce.przeslonieteUdzial * 2));
  return { ...w, ocena };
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
    const ma = odsuniecie(b, { kondygnacje: n, wielorodzinny, liniaZabudowy: z.ustalenia.liniaZabudowy }).metry;
    const jest = Math.min(...obrysy.map((o) => odlegloscDoLinii([o], b.punkty)));
    if (jest - ma < najgorszy.zapas) najgorszy = { zapas: jest - ma, bok: b.id, jest, ma };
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
      !zabaw,
      zabaw
        ? `nie mieści się ${zabaw}; ${w.bryly.length === 1 ? 'można go pominąć, jeśli do 750 m jest publiczny plac dwa razy większy od wymaganego' : 'trzeba zmniejszyć zabudowę'}`
        : `${Math.ceil(WT.placZabaw(w.mieszkania))} m²`,
      WT.PODSTAWY.placZabaw,
    );
    const rek = braki.find((b) => b.startsWith('miejsce rekreacyjne'));
    if (w.bryly.length > 1)
      dodaj('Miejsce rekreacyjne', !rek, rek ? `nie mieści się ${rek}` : 'zmieszczone', WT.PODSTAWY.rekreacja);
  }
  if (wielorodzinny && !w.teren.odpady)
    dodaj('Odpady', 'uwaga', 'brak miejsca 10 m od okien; śmietnik trzeba umieścić w budynku', WT.PODSTAWY.odpady);

  dodaj(
    'Nasłonecznienie mieszkań',
    s.udzial >= 0.85 ? true : s.udzial >= 0.4 ? 'uwaga' : false,
    `${proc(s.udzial)} elewacji parteru ma ${pl(s.wymaganeGodziny, 1)} h słońca${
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
  const uloz = (n: number) => generujUklady(z, n, wysokoscBudynku(n, program.wysokoscKondygnacji));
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

  const warianty: (Wariant & { ocena: number })[] = [];
  let glowny: Kandydat | null = null;
  for (const s of strategie) {
    const lista = kandydaci(uklady, limity, program, s.p, s.n);
    const pierwszy = lista[0];
    if (!pierwszy) continue;
    if (!glowny || pierwszy.stan.powierzchnie.pum > glowny.stan.powierzchnie.pum) glowny = pierwszy;
    const dopracowane = roznorodne(lista, 5).map((k) => dopracuj(k, x, s.nazwa));
    // Wariant, który nie mieści parkingu albo zieleni, nie jest wariantem. Zostaje informacja, że się nie da.
    const mieszczaSie = dopracowane.filter(
      (w) => !w.kontrole.some((c) => c.status === 'niespełnione' && ['Miejsca postojowe', 'Zieleń'].includes(c.nazwa)),
    );
    if (!mieszczaSie.length) uwagi.push(`Wariant „${s.nazwa}” nie mieści się na działce przy tych wskaźnikach.`);
    const naj = mieszczaSie.sort((a, b) => b.ocena - a.ocena)[0];
    if (naj && !warianty.some((w) => Math.abs(w.powierzchnie.pum - naj.powierzchnie.pum) < 1 && w.nazwa !== naj.nazwa))
      warianty.push(naj);
  }
  warianty.sort((a, b) => b.powierzchnie.pum - a.powierzchnie.pum);
  warianty.forEach((w, i) => {
    w.id = `W${i + 1}`;
  });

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
    warianty: warianty.map(({ ocena: _, ...w }) => w),
    dzwignie: glowny ? policzDzwignie(uklady, x, glowny, uloz) : [],
    uwagi,
  };
}

/** Kilka najlepszych, ale nie siedem prawie identycznych. */
function roznorodne(lista: Kandydat[], ile: number): Kandydat[] {
  const wynik: Kandydat[] = [];
  const klucz = (k: Kandydat) =>
    [
      k.stan.kondygnacje,
      k.stan.rzuty.length,
      k.stan.skrzydla.length,
      zaokr((k.stan.skrzydla[0]?.kat ?? 0) * 6),
      k.uklad[0]?.kotwica,
      k.ostrozny,
    ].join('/');
  const widziane = new Set<string>();
  for (const k of lista) {
    const c = klucz(k);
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
