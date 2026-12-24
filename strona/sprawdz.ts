/** Strona „Sprawdź działkę”: pyta serwer o dane z rejestrów, a budynek układa na miejscu, w osobnym wątku. */
import type { CzescBadania, LimityDlaStrony } from '../src/api.js';
import { dxfKoncepcji } from '../src/cad/geodezja.js';
import type { OdczytanaZasada, OdczytanyLimit, PoleLimitu } from '../src/data/limity.js';
import type { Zagrozenie } from '../src/data/zagrozenia.js';
import { type LosBudynkow, ocenIstniejace } from '../src/engine/istniejace.js';
import type { Ustalenia, Zabudowa } from '../src/engine/typy.js';
import { strefaPlanu, type Teren, ustaleniaZLimitow } from '../src/licz.js';
import { naChlonnosc, type Parametry, pasujeDoSymbolu, ustalenia } from '../src/parametry.js';
import type { Scena } from '../src/render/scena.js';
import type { Wynik, Zlecenie } from './licz.worker.js';

type Dziecko = Node | string | null | undefined | false;
/** Element z treścią wstawianą jako tekst, więc nic z rejestru nie stanie się kodem strony. */
function el<K extends keyof HTMLElementTagNameMap>(
  nazwa: K,
  atr: Record<string, string | boolean | ((e: Event) => void) | undefined> = {},
  ...dzieci: Dziecko[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(nazwa);
  for (const [k, v] of Object.entries(atr)) {
    if (typeof v === 'function') e.addEventListener(k, v);
    else if (v === true) e.setAttribute(k, '');
    else if (typeof v === 'string') e.setAttribute(k, v);
  }
  e.append(...dzieci.filter((d): d is Node | string => !!d));
  return e;
}
const id = <T extends HTMLElement>(x: string) => document.getElementById(x) as T;
const pl = (v: number, m = 0) => v.toLocaleString('pl-PL', { maximumFractionDigits: m, useGrouping: true });
const link = (url: string, tekst: string) =>
  /^https?:\/\//.test(url) ? el('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, tekst) : tekst;

const API = document.querySelector<HTMLMetaElement>('meta[name=api]')?.content ?? 'api/';
const formularz = id<HTMLFormElement>('szukaj');
const pole = id<HTMLInputElement>('q');
const stan = id('stan');
const wynik = id('wynik');

const ZABUDOWY: [Zabudowa, string][] = [
  ['jednorodzinna', 'Domy wolno stojące'],
  ['blizniacza', 'Bliźniaki'],
  ['szeregowa', 'Szeregowce'],
  ['wielorodzinna', 'Bloki'],
  ['biurowa', 'Biura'],
  ['handlowa', 'Sklepy i usługi'],
  ['magazynowa', 'Hale i magazyny'],
];

type Limit =
  'intensywnosc' | 'zabudowa_proc' | 'zielen_proc' | 'wysokosc' | 'kondygnacje' | 'parking' | 'linia_zabudowy';
interface OpisLimitu {
  nazwa: string;
  jednostka: string;
  krok: number;
  maks: number;
  z?: PoleLimitu;
  /** Nazwa, pod którą silnik zwraca wartość, jakiej naprawdę użył. */
  w: string;
}
const LIMITY: Record<Limit, OpisLimitu> = {
  intensywnosc: { nazwa: 'Intensywność do', jednostka: '', krok: 0.1, maks: 20, z: 'intensywnosc', w: 'Intensywność' },
  zabudowa_proc: {
    nazwa: 'Zabudowa do',
    jednostka: '%',
    krok: 1,
    maks: 100,
    z: 'zabudowa',
    w: 'Powierzchnia zabudowy',
  },
  zielen_proc: { nazwa: 'Zieleń od', jednostka: '%', krok: 1, maks: 100, z: 'zielen', w: 'Powierzchnia biologicznie' },
  wysokosc: { nazwa: 'Wysokość do', jednostka: 'm', krok: 0.5, maks: 250, z: 'wysokosc', w: 'Wysokość' },
  kondygnacje: { nazwa: 'Kondygnacje do', jednostka: '', krok: 1, maks: 60, z: 'kondygnacje', w: 'Kondygnacje' },
  parking: { nazwa: 'Parking od', jednostka: '', krok: 0.1, maks: 10, z: 'parking', w: 'Miejsca postojowe' },
  linia_zabudowy: { nazwa: 'Linia zabudowy', jednostka: 'm od drogi', krok: 0.5, maks: 100, w: 'Linia zabudowy' },
};
type Skad = 'uchwała' | 'plan ogólny' | 'Twoje';

/** Zasady kształtowania budynku. Nazwy są takie jak parametry w rozmowie, więc idą dalej bez tłumaczenia. */
type Regula =
  | 'dach'
  | 'kat_dachu'
  | 'okap'
  | 'w_poddaszu'
  | 'jeden_dom'
  | 'min_dzialka'
  | 'min_front'
  | 'elewacja'
  | 'bez_podziemia';
type WartoscReguly = string | number | boolean;
interface OpisReguly {
  nazwa: string;
  jednostka?: string;
  typ: 'liczba' | 'tekst' | 'tak' | 'dach';
  /** Dla jakiej zabudowy to pole ma sens. */
  dla: 'domy' | 'bloki' | 'wszystko';
  z: OdczytanaZasada['pole'] | 'minDzialka';
}
const REGULY: Record<Regula, OpisReguly> = {
  dach: { nazwa: 'Dach', typ: 'dach', dla: 'wszystko', z: 'dach' },
  kat_dachu: { nazwa: 'Kąt dachu', jednostka: '°', typ: 'tekst', dla: 'wszystko', z: 'dach' },
  okap: { nazwa: 'Okap do', jednostka: 'm', typ: 'liczba', dla: 'wszystko', z: 'okap' },
  w_poddaszu: { nazwa: 'Ostatnia kondygnacja w poddaszu', typ: 'tak', dla: 'wszystko', z: 'poddasze' },
  jeden_dom: { nazwa: 'Jeden dom na działce', typ: 'tak', dla: 'domy', z: 'jedenDom' },
  min_dzialka: { nazwa: 'Nowa działka od', jednostka: 'm²', typ: 'liczba', dla: 'domy', z: 'minDzialka' },
  min_front: { nazwa: 'Jej front od', jednostka: 'm', typ: 'liczba', dla: 'domy', z: 'front' },
  elewacja: { nazwa: 'Elewacja do', jednostka: 'm', typ: 'liczba', dla: 'wszystko', z: 'elewacja' },
  bez_podziemia: { nazwa: 'Bez kondygnacji podziemnych', typ: 'tak', dla: 'bloki', z: 'bezPodziemia' },
};

/** Wszystko o jednej sprawdzanej działce. Nowe wyszukiwanie zaczyna od pustego. */
interface Badanie {
  nr: number;
  teren?: Teren;
  plan?: Extract<CzescBadania, { c: 'plan' }>;
  limity?: LimityDlaStrony;
  zabudowa: Zabudowa;
  wartosci: Partial<Record<Limit, { v: number; skad: Skad; cytat?: string; inne?: string }>>;
  parkowanie: 'auto' | 'naziemne' | 'podziemne';
  reguly: Partial<Record<Regula, { v: WartoscReguly; skad: Skad; cytat?: string }>>;
  /** Najmniejsze wartości z uchwały: nie wpisuje się ich, tylko sprawdza. */
  minima: Pick<Ustalenia, 'minIntensywnosc' | 'minWysokosc' | 'minKondygnacje' | 'wysokoscStromy'>;
  /** Co z budynkami, które już stoją. */
  istniejace?: LosBudynkow;
  /** Użytkownik wie, że nie ma limitów z planu, i mimo to chce zobaczyć budynek. */
  mimoTo?: boolean;
  scena?: Scena;
}
let nr = 0;
const noweBadanie = (n: number): Badanie => ({
  nr: n,
  zabudowa: 'wielorodzinna',
  wartosci: {},
  parkowanie: 'auto',
  reguly: {},
  minima: {},
});
let b: Badanie = noweBadanie(0);

// ── Postęp ──────────────────────────────────────────────────────────────────────────────────────────────

const KROKI = { teren: 'Działka', plan: 'Plan', limity: 'Uchwała', zagrozenia: 'Zagrożenia', model: 'Budynek' };
type Krok = keyof typeof KROKI;
type StanKroku = 'czeka' | 'trwa' | 'jest' | 'brak';
let kroki: Record<Krok, StanKroku>;
function krok(k: Krok, s: StanKroku) {
  kroki[k] = s;
  stan.replaceChildren(
    ...(Object.keys(KROKI) as Krok[]).map((x) =>
      el(
        'span',
        { class: `krok ${kroki[x]}` },
        KROKI[x],
        el('i', {}, { czeka: '', trwa: '…', jest: ' ✓', brak: ' –' }[kroki[x]]),
      ),
    ),
  );
}

// ── Arkusze ─────────────────────────────────────────────────────────────────────────────────────────────

const arkusz = (ident: string, tytul: string, ...tresc: Dziecko[]) =>
  el(
    'section',
    { class: 'arkusz', id: ident, 'aria-labelledby': `t-${ident}` },
    el('h2', { id: `t-${ident}` }, tytul),
    ...tresc,
  );
const czekam = (tekst: string) => el('p', { class: 'czekam' }, tekst);

/** „Dojazd: od boku A” → para nazwa i wartość; zdania bez dwukropka zostają zdaniami. */
function wiersze(tekst: string, bez: RegExp = /^$/): HTMLElement {
  const dl = el('dl', { class: 'fakty' });
  for (const l of tekst.split('\n').filter((x) => x.trim() && !bez.test(x))) {
    const m = l.match(/^([^:]{3,44}?): (.+)$/);
    const pow = l.match(/^Powierzchnia (.+)$/);
    if (pow) dl.append(el('div', {}, el('dt', {}, 'Powierzchnia'), el('dd', {}, pow[1] as string)));
    else if (m) dl.append(el('div', {}, el('dt', {}, m[1] as string), el('dd', {}, m[2] as string)));
    else dl.append(el('div', { class: 'cale' }, el('dt', {}, ''), el('dd', {}, l)));
  }
  return dl;
}

/** Oznaczenia użytków z ewidencji. Od nich zależy, czy grunt trzeba odrolnić. */
const UZYTKI: Record<string, string> = {
  B: 'tereny mieszkaniowe',
  Ba: 'tereny przemysłowe',
  Bi: 'inne tereny zabudowane',
  Bp: 'zurbanizowane niezabudowane',
  Bz: 'rekreacja i wypoczynek',
  R: 'grunty orne',
  S: 'sady',
  Ł: 'łąki',
  Ps: 'pastwiska',
  Br: 'zabudowa na gruntach rolnych',
  Ls: 'las',
  Lz: 'zadrzewienia',
  dr: 'droga',
  Tk: 'tereny kolejowe',
  Tp: 'grunty pod drogi',
  Wp: 'wody',
  N: 'nieużytki',
};
const uzytki = (l: string[]) =>
  l
    .map((u) => {
      const k = u.match(/^(Ba|Bi|Bp|Bz|Br|Ps|Ls|Lz|dr|Tk|Tp|Wp|B|R|S|Ł|N)/)?.[1];
      return k ? `${u} (${UZYTKI[k]})` : u;
    })
    .join(', ');

/** Najważniejsze o działce, krótko. Długości wszystkich boków są pod rozwijanym nagłówkiem. */
function fakty(t: Teren, opis: string): HTMLElement {
  const znajdz = (r: RegExp) =>
    opis
      .split('\n')
      .find((l) => r.test(l))
      ?.replace(r, '');
  const lista: [string, Dziecko][] = [
    ['Powierzchnia', znajdz(/^Powierzchnia /)],
    ['Stoi tu', znajdz(/^NA DZIAŁCE STOI: /) ?? znajdz(/^Zabudowa działki: /)],
    [
      'Dojazd',
      znajdz(/^Dojazd: /)?.replace(
        /^od boku ([A-Z, ]+)\./,
        (_, bok) => `${bok.includes(',') ? 'od boków' : 'od boku'} ${bok}.`,
      ),
    ],
    ['Użytki', t.ewidencja?.uzytki.length ? uzytki(t.ewidencja.uzytki) : 'brak danych z powiatu'],
    ['Właściciel', t.ewidencja?.wlasnosc ?? 'brak danych z powiatu'],
    ['Wolne obok', znajdz(/^Niezabudowane działki obok: /)],
    [
      'Boki',
      el(
        'details',
        {},
        el('summary', {}, `${t.dzialka.boki.filter((x) => x.dlugosc >= 3).length}, pokaż długości`),
        znajdz(/^Boki: /) ?? '',
      ),
    ],
  ];
  const dl = el('dl', { class: 'fakty' });
  for (const [n, w] of lista) if (w) dl.append(el('div', {}, el('dt', {}, n), el('dd', {}, w)));
  return dl;
}

function pokazTeren(c: Extract<CzescBadania, { c: 'teren' }>) {
  b.teren = c.teren;
  const stoi = ocenIstniejace(c.teren.osm?.naDzialce, c.teren.dzialka);
  b.istniejace = stoi ? (stoi.budynki.some((x) => x.zostaje) ? 'zostaja' : 'rozbiorka') : undefined;
  const [pierwszy = ''] = c.opis.split('\n');
  const m = pierwszy.match(/^(?:Działka|Działek \d+:) (.+?) \((.+)\)$/);
  wynik.hidden = false;
  wynik.replaceChildren(
    arkusz(
      'dzialka',
      c.teren.ewid.length > 1 ? `Działek: ${c.teren.ewid.length}` : `Działka ${m?.[1] ?? c.teren.nazwa}`,
      el('p', { class: 'gdzie' }, c.teren.ewid.length > 1 ? `${c.teren.nazwa}. ` : '', m?.[2] ?? ''),
      el('div', { id: 'alarm' }),
      el('div', { class: 'dwie', id: 'obok-planu' }, fakty(c.teren, c.opis), el('div', { id: 'rysunek' })),
      c.teren.uwagi.length > 0 && el('p', { class: 'drobne' }, c.teren.uwagi.join(' ')),
    ),
    arkusz('plan', 'Czy wolno tu budować', czekam('Czytam plan miejscowy i ogólny…')),
    arkusz('budynek', 'Co się zmieści', czekam('Najpierw plan, potem budynek…')),
    arkusz(
      'zagrozenia',
      'Co może zaskoczyć',
      czekam('Sprawdzam 16 rzeczy: powódź, osuwiska, sieci, ochronę przyrody…'),
    ),
  );
  b.zabudowa = c.teren.dzialka.powierzchnia < 1800 ? 'jednorodzinna' : 'wielorodzinna';
  krok('teren', 'jest');
  krok('plan', 'trwa');
  krok('zagrozenia', 'trwa');
  document.title = `${c.teren.nazwa} – Działkowiec`;
  history.replaceState(null, '', `#${encodeURIComponent(pole.value.trim())}`);
  id('dzialka').scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function pokazPlan(c: Extract<CzescBadania, { c: 'plan' }>) {
  b.plan = c;
  b.zabudowa = c.proponowana;
  if (c.rysunek)
    id('rysunek').replaceChildren(
      el(
        'figure',
        {},
        el('img', {
          src: c.rysunek,
          alt: 'Rysunek planu miejscowego z czerwonym obrysem działki',
          width: '640',
          height: '640',
        }),
        el('figcaption', {}, 'Rysunek planu. Działka w czerwonym obrysie, północ u góry.'),
      ),
    );
  id('plan').replaceChildren(
    el('h2', { id: 't-plan' }, 'Czy wolno tu budować'),
    wiersze(c.opis),
    ...[c.ostrzezenie && el('p', { class: 'ostrzezenie' }, c.ostrzezenie)].filter((x) => !!x),
    el('div', { id: 'uchwala' }),
    el('p', { class: 'drobne' }, c.czas),
  );
  for (const [k, v] of Object.entries(c.ogolny?.ustalenia ?? {})) {
    const cel = (
      {
        intensywnosc: 'intensywnosc',
        zabudowa: 'zabudowa_proc',
        zielen: 'zielen_proc',
        wysokosc: 'wysokosc',
      } as Record<string, Limit>
    )[k];
    if (cel && typeof v === 'number')
      b.wartosci[cel] = {
        v: zaokr(k === 'zabudowa' || k === 'zielen' ? v * 100 : v),
        skad: 'plan ogólny',
        cytat: c.ogolny?.opis,
      };
  }
  const czytam = c.jest !== false && !!c.symbol && c.uchwaly.length > 0;
  krok('plan', 'jest');
  krok('limity', czytam ? 'trwa' : 'brak');
  if (czytam) id('uchwala').append(czekam(`Czytam uchwałę dla terenu ${c.symbol}. Duży plik potrafi iść pół minuty…`));
  budynek();
  licz();
}

const zaokr = (v: number) => Math.round(v * 100) / 100;

/** Wstawia limity z uchwały dla wybranego rodzaju zabudowy. Wartości wpisanych ręcznie nie rusza. */
function zUchwaly() {
  if (b.limity?.stan !== 'jest') return;
  for (const k of Object.keys(b.wartosci) as Limit[]) if (b.wartosci[k]?.skad !== 'Twoje') delete b.wartosci[k];
  const odczyt = b.limity.odczyty[b.zabudowa];
  const pow = b.teren?.dzialka.powierzchnia ?? 0;
  for (const k of Object.keys(b.reguly) as Regula[]) if (b.reguly[k]?.skad !== 'Twoje') delete b.reguly[k];
  const u: Ustalenia = odczyt ? ustaleniaZLimitow(odczyt, b.zabudowa, pow) : {};
  b.minima = Object.fromEntries(
    (['minIntensywnosc', 'minWysokosc', 'minKondygnacje', 'wysokoscStromy'] as const).flatMap((k) =>
      u[k] === undefined ? [] : [[k, u[k]]],
    ),
  );
  const wPoddaszu = u.pelneKondygnacje !== undefined && u.pelneKondygnacje < (u.kondygnacje ?? 0);
  const odczytane: Partial<Record<Regula, WartoscReguly | undefined>> = {
    dach: u.dach,
    kat_dachu: u.katDachu && (u.katDachu[0] === u.katDachu[1] ? String(u.katDachu[0]) : u.katDachu.join('–')),
    okap: u.okap,
    w_poddaszu: wPoddaszu || undefined,
    jeden_dom: u.jedenDom,
    min_dzialka: u.minDzialka,
    min_front: u.minFront,
    elewacja: u.maksElewacja,
    bez_podziemia: u.bezPodziemia,
  };
  for (const [k, v] of Object.entries(odczytane) as [Regula, WartoscReguly | undefined][]) {
    if (v === undefined || b.reguly[k]) continue;
    const z = REGULY[k].z;
    const cytat = odczyt?.zasady.find((x) => x.pole === z)?.cytat ?? odczyt?.limity.find((x) => x.pole === z)?.cytat;
    b.reguly[k] = { v, skad: 'uchwała', cytat };
  }
  const zMetrow = odczyt?.limity.find((l) => l.pole === 'zabudowaM2');
  for (const [k, o] of Object.entries(LIMITY) as [Limit, OpisLimitu][]) {
    let l: OdczytanyLimit | undefined = odczyt?.limity.find((x) => x.pole === o.z);
    if (k === 'zabudowa_proc' && zMetrow && pow && (!l || zMetrow.wartosc / pow < l.wartosc))
      l = { ...zMetrow, wartosc: Math.min(1, zMetrow.wartosc / pow), inne: undefined };
    if (!l || b.wartosci[k]?.skad === 'Twoje') continue;
    const proc = o.jednostka === '%';
    const slowem = (v: number) => `${pl(proc ? v * 100 : v, 2)}${o.jednostka ? ` ${o.jednostka}` : ''}`;
    b.wartosci[k] = {
      v: zaokr(proc ? l.wartosc * 100 : l.wartosc),
      skad: 'uchwała',
      cytat: l.cytat,
      inne: l.inne?.map(slowem).join(', '),
    };
  }
  // „2 kondygnacje i poddasze” to razem trzy, więc do pola idzie liczba z poddaszem.
  if (wPoddaszu && u.kondygnacje && b.wartosci.kondygnacje?.skad !== 'Twoje')
    b.wartosci.kondygnacje = {
      v: u.kondygnacje,
      skad: 'uchwała',
      cytat: odczyt?.zasady.find((x) => x.pole === 'poddasze')?.cytat,
    };
  pokazOdczyt();
}

const NAZWY: Record<PoleLimitu, [string, (v: number) => string]> = {
  intensywnosc: ['Intensywność', (v) => `do ${pl(v, 3)}`],
  zabudowa: ['Powierzchnia zabudowy', (v) => `do ${pl(v * 100, 1)}%`],
  zabudowaM2: ['Powierzchnia zabudowy', (v) => `do ${pl(v)} m²`],
  zielen: ['Zieleń', (v) => `od ${pl(v * 100, 1)}%`],
  wysokosc: ['Wysokość', (v) => `do ${pl(v, 1)} m`],
  kondygnacje: ['Kondygnacje', (v) => `do ${pl(v)}`],
  parking: ['Miejsca parkingowe', (v) => pl(v, 2)],
  minDzialka: ['Działka na dom', (v) => `od ${pl(v)} m²`],
};
const st = (v: number) => pl(v, 1);
/** Zasada z uchwały w dwóch częściach: czego dotyczy i co mówi. */
function nazwijZasade(z: OdczytanaZasada): [string, string] {
  switch (z.pole) {
    case 'dach': {
      const kat = z.kat ? ` ${z.kat[0] === z.kat[1] ? st(z.kat[0]) : `${st(z.kat[0])}–${st(z.kat[1])}`}°` : '';
      return ['Dach', `${{ plaski: 'płaski', stromy: 'stromy', dowolny: 'płaski albo stromy' }[z.wartosc]}${kat}`];
    }
    case 'poddasze':
      return [
        'Poddasze',
        z.razem
          ? `kondygnacja nr ${z.razem} tylko w poddaszu`
          : z.wartosc === 'dodatkowe'
            ? 'użytkowe, ponad liczbę kondygnacji'
            : 'ostatnia kondygnacja w poddaszu',
      ];
    case 'okap':
      return ['Okap', `do ${st(z.wartosc)} m`];
    case 'kalenica':
      return ['Wysokość z dachem stromym', `do ${st(z.wartosc)} m`];
    case 'front':
      return ['Front działki', `od ${st(z.wartosc)} m`];
    case 'elewacja':
      return ['Elewacja frontowa', `do ${st(z.wartosc)} m`];
    case 'jedenDom':
      return ['Liczba domów', 'jeden na działce'];
    case 'bezPodziemia':
      return ['Podziemie', 'zakazane'];
    case 'minIntensywnosc':
      return ['Najmniejsza intensywność', pl(z.wartosc, 2)];
    case 'minWysokosc':
      return ['Najmniejsza wysokość', `${st(z.wartosc)} m`];
    case 'minKondygnacje':
      return ['Najmniej kondygnacji', pl(z.wartosc)];
  }
}
/** Każda odczytana liczba obok zdania, z którego pochodzi. Sprawdzenie ma trwać pół minuty, a nie pół godziny. */
function pokazOdczyt() {
  const miejsce = document.getElementById('odczyt');
  if (!miejsce || b.limity?.stan !== 'jest') return;
  const o = b.limity.odczyty[b.zabudowa];
  const wiersz = (l: OdczytanyLimit, strefa = false) =>
    el(
      'li',
      strefa || l.inne ? { class: 'uwaga' } : {},
      el('b', {}, `${NAZWY[l.pole][0]}: ${NAZWY[l.pole][1](l.wartosc)}`),
      strefa ? el('span', {}, ' tylko w strefie z rysunku planu') : '',
      l.inne ? el('span', {}, ` w tekście jest też: ${l.inne.map(NAZWY[l.pole][1]).join(', ')}`) : '',
      el('q', {}, l.cytat),
    );
  miejsce.replaceChildren(
    ...(o?.zakaz ? [el('p', { class: 'ostrzezenie' }, 'Uchwała zakazuje tu budynków: ', el('q', {}, o.zakaz))] : []),
    ...(o?.limity.length || o?.wStrefie.length || o?.zasady.length
      ? [
          el('p', {}, 'Limity odczytał program. Porównaj każdą liczbę ze zdaniem uchwały pod nią; złą popraw niżej.'),
          el(
            'ul',
            { class: 'odczyt' },
            ...o.limity.map((l) => wiersz(l)),
            ...o.wStrefie.map((l) => wiersz(l, true)),
            ...o.zasady.map((z) => el('li', {}, el('b', {}, nazwijZasade(z).join(': ')), el('q', {}, z.cytat))),
          ),
        ]
      : [
          el(
            'p',
            { class: 'ostrzezenie' },
            'Z zapisów tego terenu program nie odczytał żadnego limitu. Otwórz je i wpisz limity niżej.',
          ),
        ]),
  );
}

function pokazLimity(c: LimityDlaStrony) {
  b.limity = c;
  const miejsce = id('uchwala');
  krok('limity', c.stan === 'jest' ? 'jest' : 'brak');
  if (c.stan === 'jest') {
    miejsce.replaceChildren(
      el('p', {}, 'Uchwała: ', link(c.url, `zapisy dla terenu ${c.symbol}`), '.'),
      el('div', { id: 'odczyt' }),
      (c.nowsze.length > 0 &&
        el(
          'p',
          { class: 'ostrzezenie' },
          'Plan był potem zmieniany. Sprawdź, czy zmiana dotyczy tego terenu: ',
          ...c.nowsze
            .slice(0, 4)
            .flatMap((x, i) => [
              i ? '; ' : '',
              link(
                x.url,
                `${x.tytul.match(/^uchwał\S* nr \S+/i)?.[0] ?? 'uchwała'}${x.od ? ` z ${x.od.slice(0, 4)} r.` : ''}`,
              ),
            ]),
          '.',
        )) ||
        '',
      el('details', {}, el('summary', {}, 'Pokaż zapisy uchwały'), el('div', { class: 'zapisy' }, c.tresc)),
    );
    zUchwaly();
  } else {
    const symbol = el('input', {
      name: 'symbol',
      id: 'symbol',
      maxlength: '24',
      autocomplete: 'off',
      placeholder: 'np. 12MN',
      required: true,
    });
    symbol.value = c.symbol ?? '';
    const url = el('input', {
      name: 'url',
      id: 'url',
      type: 'url',
      maxlength: '600',
      autocomplete: 'off',
      placeholder: 'https://… (jeśli masz)',
    });
    const potrzebny = c.powod !== 'symbol' || !b.plan?.uchwaly.length;
    const f = el(
      'form',
      {
        class: 'wlasna',
        submit: (e) => {
          e.preventDefault();
          void czytaj(symbol.value.trim(), url.value.trim());
        },
      },
      el('label', { for: 'symbol' }, 'Symbol terenu', symbol),
      potrzebny && el('label', { for: 'url' }, 'Link do uchwały', url),
      el('button', { class: 'guzik', type: 'submit' }, 'Czytaj uchwałę'),
    );
    miejsce.replaceChildren(
      el('p', { class: 'ostrzezenie' }, c.opis, c.url ? ' ' : '', c.url ? link(c.url, 'Otwórz uchwałę') : ''),
      f,
      ...(c.symbole?.length ? [el('p', { class: 'drobne' }, `Symbole w tekście: ${c.symbole.join(', ')}`)] : []),
      ...(c.tresc
        ? [el('details', {}, el('summary', {}, 'Pokaż znalezione fragmenty'), el('div', { class: 'zapisy' }, c.tresc))]
        : []),
    );
  }
  budynek();
  licz();
}

async function czytaj(symbol: string, url: string) {
  const mojNr = b.nr;
  id('uchwala').replaceChildren(czekam(`Czytam uchwałę dla terenu ${symbol}…`));
  krok('limity', 'trwa');
  try {
    const r = await fetch(`${API}limity`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ dzialka: b.teren?.nazwa, symbol, ...(url ? { url } : {}) }),
    });
    const d = (await r.json().catch(() => ({ blad: 'serwer nie odpowiada' }))) as LimityDlaStrony & { blad?: string };
    if (mojNr !== b.nr) return;
    pokazLimity(
      r.ok ? d : { stan: 'brak', powod: 'blad', symbol, opis: d.blad ?? 'Nie udało się przeczytać uchwały.' },
    );
  } catch {
    if (mojNr === b.nr) pokazLimity({ stan: 'brak', powod: 'blad', symbol, opis: 'Brak połączenia z serwerem.' });
  }
}

const POZIOMY: Record<Zagrozenie['poziom'], string> = {
  stop: 'Stop',
  uwaga: 'Uwaga',
  'brak danych': 'Brak danych',
  ok: 'Czysto',
};
function pokazZagrozenia(c: Extract<CzescBadania, { c: 'zagrozenia' }>) {
  const wazne = [...c.lista.filter((z) => z.poziom === 'stop'), ...c.lista.filter((z) => z.poziom === 'uwaga')];
  const nieznane = c.lista.filter((z) => z.poziom === 'brak danych');
  const dobre = c.lista.filter((z) => z.poziom === 'ok');
  id('zagrozenia').replaceChildren(
    el('h2', { id: 't-zagrozenia' }, 'Co może zaskoczyć'),
    (wazne.length === 0 && el('p', {}, 'W sprawdzonych rejestrach nie ma nic, co utrudnia budowę.')) || '',
    el(
      'ul',
      { class: 'zagrozenia' },
      ...wazne.map((z) =>
        el(
          'li',
          { class: z.poziom },
          el('h3', {}, el('b', {}, POZIOMY[z.poziom]), ` ${z.nazwa}`),
          el('p', {}, z.fakt.charAt(0).toUpperCase() + z.fakt.slice(1), '.'),
          z.skutek && el('p', {}, `Skutek: ${z.skutek}.`),
          z.zrob && el('p', {}, `Zrób: ${z.zrob}.`),
          z.zrodlo && el('p', { class: 'drobne' }, `Źródło: ${z.zrodlo}`),
        ),
      ),
    ),
    (dobre.length > 0 &&
      el('p', {}, el('b', {}, 'Czysto: '), `${dobre.map((z) => z.nazwa.toLowerCase()).join(', ')}.`)) ||
      '',
    (nieznane.length > 0 &&
      el(
        'p',
        {},
        el('b', {}, 'Brak danych: '),
        `${nieznane.map((z) => z.nazwa.toLowerCase()).join(', ')}. Serwery nie odpowiedziały, więc sprawdź to osobno.`,
      )) ||
      '',
    el(
      'details',
      {},
      el('summary', {}, 'Czego żaden rejestr nie powie'),
      el('ul', {}, ...c.pozaZasiegiem.map((x) => el('li', {}, x))),
    ),
  );
  // To, co przekreśla budowę, ma być widać przed jakąkolwiek liczbą metrów.
  id('alarm').replaceChildren(
    ...c.lista
      .filter((z) => z.poziom === 'stop')
      .map((z) =>
        el(
          'p',
          { class: 'alarm' },
          el('b', {}, `Stop: ${z.nazwa.toLowerCase()}. `),
          z.fakt.charAt(0).toUpperCase() + z.fakt.slice(1),
          '. ',
          el(
            'a',
            {
              href: '#zagrozenia',
              click: (e) => {
                e.preventDefault();
                id('zagrozenia').scrollIntoView({ behavior: 'smooth' });
              },
            },
            'Co z tym zrobić',
          ),
        ),
      ),
  );
  krok('zagrozenia', 'jest');
}

// ── Budynek ─────────────────────────────────────────────────────────────────────────────────────────────

const WAZNE: Limit[] = ['intensywnosc', 'zabudowa_proc', 'wysokosc', 'kondygnacje'];
const saWazne = () => WAZNE.some((k) => b.wartosci[k]);
/**
 * Gdy działkę obejmuje plan, a limitów nie znamy, duża liczba metrów byłaby zgadywaniem: plan może tu dopuszczać
 * dwa piętra albo sam trawnik. Budynek pojawia się dopiero z limitami albo na wyraźne życzenie.
 */
const gotowe = () => !!b.mimoTo || (!zakaz() && (saWazne() || b.plan?.jest === false));
/** Zdanie uchwały, które zakazuje tu budynków. Bywa schowane na końcu, za intensywnością i wysokością. */
const zakaz = () => (b.limity?.stan === 'jest' ? b.limity.odczyty[b.zabudowa]?.zakaz : undefined);

/** Formularz limitów i ramka z modelem. Ramka powstaje raz, żeby zmiana limitu nie zrywała widoku. */
function budynek() {
  const s = id('budynek');
  const rodzaj = el(
    'select',
    {
      id: 'rodzaj',
      change: () => {
        b.zabudowa = rodzaj.value as Zabudowa;
        zUchwaly();
        budynek();
        licz();
      },
    },
    ...ZABUDOWY.map(([k, n]) => el('option', { value: k, selected: k === b.zabudowa }, n)),
  );
  const parkowanie = el(
    'select',
    {
      id: 'parkowanie',
      change: () => {
        b.parkowanie = parkowanie.value as Badanie['parkowanie'];
        licz();
      },
    },
    ...(['auto', 'naziemne', 'podziemne'] as const).map((k) =>
      el(
        'option',
        { value: k, selected: k === b.parkowanie },
        { auto: 'najlepszy', naziemne: 'na terenie', podziemne: 'pod ziemią' }[k],
      ),
    ),
  );
  const jednostkaParkingu = ['biurowa', 'handlowa', 'magazynowa'].includes(b.zabudowa)
    ? 'na 100 m²'
    : b.zabudowa === 'wielorodzinna'
      ? 'na mieszkanie'
      : 'na dom';
  const pola = (Object.entries(LIMITY) as [Limit, OpisLimitu][]).map(([k, o]) => {
    const w = b.wartosci[k];
    const i = el('input', {
      id: `l-${k}`,
      type: 'number',
      min: '0',
      max: String(o.maks),
      step: String(o.krok),
      inputmode: 'decimal',
      'data-limit': k,
      'aria-describedby': `z-${k}`,
    });
    if (w) i.value = String(w.v);
    i.addEventListener('input', () => {
      if (i.value === '' || !Number.isFinite(i.valueAsNumber)) delete b.wartosci[k];
      else b.wartosci[k] = { v: i.valueAsNumber, skad: 'Twoje' };
      id(`z-${k}`).replaceChildren(i.value === '' ? 'bez limitu' : 'Twoje');
      podstawa();
      licz(450);
    });
    const zrodlo = el('div', { class: 'zrodlo', id: `z-${k}` });
    if (w?.cytat)
      zrodlo.append(
        el(
          'details',
          {},
          el('summary', {}, w.skad === 'uchwała' ? 'z uchwały' : w.skad),
          el('q', {}, w.cytat),
          w.inne ? el('span', {}, ` W tekście jest też: ${w.inne}.`) : '',
        ),
      );
    else zrodlo.append(w ? w.skad : 'bez limitu');
    return el(
      'div',
      { class: 'limit' },
      el('label', { for: `l-${k}` }, o.nazwa),
      el('span', { class: 'liczba' }, i, ` ${k === 'parking' ? jednostkaParkingu : o.jednostka}`),
      zrodlo,
    );
  });
  const los = el(
    'select',
    {
      id: 'istniejace',
      change: () => {
        b.istniejace = los.value as LosBudynkow;
        licz();
      },
    },
    el('option', { value: 'zostaja', selected: b.istniejace === 'zostaja' }, 'zostaje'),
    el('option', { value: 'rozbiorka', selected: b.istniejace === 'rozbiorka' }, 'do rozbiórki'),
  );
  const panel = el(
    'div',
    { class: 'panel', id: 'panel' },
    el('div', { class: 'limit' }, el('label', { for: 'rodzaj' }, 'Zabudowa'), rodzaj),
    b.istniejace && el('div', { class: 'limit' }, el('label', { for: 'istniejace' }, 'To, co stoi'), los),
    ...pola,
    el('div', { class: 'limit' }, el('label', { for: 'parkowanie' }, 'Miejsca parkingowe'), parkowanie),
    poleReguly(),
  );
  const stary = document.getElementById('panel');
  if (stary) {
    stary.replaceWith(panel);
  } else {
    s.replaceChildren(
      el('h2', { id: 't-budynek' }, 'Co się zmieści'),
      el('p', { id: 'zly-teren', class: 'ostrzezenie', hidden: true }),
      el('p', { id: 'podstawa' }),
      el(
        'div',
        { class: 'kreator' },
        panel,
        el(
          'div',
          { class: 'ekran' },
          el('div', { id: 'liczenie', role: 'status' }),
          el('iframe', { id: 'model', title: 'Model 3D i liczby', src: 'podglad.html', allow: 'fullscreen' }),
          el('p', { id: 'pozostale', hidden: true }),
        ),
      ),
      el(
        'div',
        { class: 'guziki', id: 'pliki' },
        ...PLIKI.map(([n, t]) =>
          el(
            'button',
            { class: 'guzik', type: 'button', click: (e) => void pobierz(n, e.currentTarget as HTMLButtonElement) },
            t,
          ),
        ),
      ),
      el(
        'p',
        { class: 'drobne' },
        'Pełną rozmowę o tej działce, z porównaniem wariantów i sprawdzeniem projektu architekta, poprowadzi Twój asystent. ',
        el('a', { href: './#instalacja' }, 'Podłącz Działkowca do czatu'),
        '.',
      ),
    );
    const m = id<HTMLIFrameElement>('model');
    m.addEventListener('load', () => {
      dopasuj(m);
      pokazScene();
    });
  }
  podstawa();
  bramka();
}

/** Dach, liczba domów i podział działki. Otwarte, gdy uchwała coś o tym mówi. */
function poleReguly(): HTMLElement {
  const domy = ['jednorodzinna', 'blizniacza', 'szeregowa'].includes(b.zabudowa);
  const widoczne = (Object.entries(REGULY) as [Regula, OpisReguly][]).filter(
    ([, o]) => o.dla === 'wszystko' || (o.dla === 'domy') === domy,
  );
  const pola = widoczne.map(([k, o]) => {
    const w = b.reguly[k];
    const opis = el('div', { class: 'zrodlo', id: `z-${k}` });
    const ustaw = (v: WartoscReguly | undefined) => {
      if (v === undefined) delete b.reguly[k];
      else b.reguly[k] = { v, skad: 'Twoje' };
      opis.replaceChildren(v === undefined ? 'bez zapisu' : 'Twoje');
      podstawa();
      licz(450);
    };
    const pole = (): HTMLElement => {
      if (o.typ === 'dach') {
        const s = el(
          'select',
          { id: `r-${k}`, change: () => ustaw(s.value || undefined) },
          ...(
            [
              ['', 'nie wiem, rysuj płaski'],
              ['plaski', 'płaski'],
              ['stromy', 'stromy'],
              ['dowolny', 'płaski albo stromy'],
            ] as const
          ).map(([v, n]) => el('option', { value: v, selected: v === (w?.v ?? '') }, n)),
        );
        return s;
      }
      const i = el('input', {
        id: `r-${k}`,
        type: o.typ === 'tak' ? 'checkbox' : o.typ === 'liczba' ? 'number' : 'text',
        ...(o.typ === 'liczba' ? { min: '0', step: 'any', inputmode: 'decimal' } : {}),
        ...(o.typ === 'tekst' ? { placeholder: '30–45', maxlength: '9', autocomplete: 'off' } : {}),
        'aria-describedby': `z-${k}`,
      });
      if (o.typ === 'tak') i.checked = w?.v === true;
      else if (w) i.value = String(w.v);
      i.addEventListener(o.typ === 'tak' ? 'change' : 'input', () => {
        if (o.typ === 'tak') ustaw(i.checked ? true : undefined);
        else if (o.typ === 'tekst') ustaw(/\d/.test(i.value) ? i.value : undefined);
        else ustaw(i.value === '' || !(i.valueAsNumber > 0) ? undefined : i.valueAsNumber);
      });
      return i;
    };
    if (w?.cytat) opis.append(el('details', {}, el('summary', {}, 'z uchwały'), el('q', {}, w.cytat)));
    else opis.append(w ? w.skad : 'bez zapisu');
    return el(
      'div',
      { class: o.typ === 'tak' ? 'limit tak' : 'limit' },
      el('label', { for: `r-${k}` }, o.nazwa),
      el('span', { class: 'liczba' }, pole(), o.jednostka ? ` ${o.jednostka}` : ''),
      opis,
    );
  });
  const otwarte = Object.keys(b.reguly).length > 0;
  return el(
    'details',
    { class: 'reguly', open: otwarte },
    el('summary', {}, domy ? 'Dach i podział działki' : 'Dach i elewacja'),
    el('div', { class: 'pola' }, ...pola),
  );
}

/** Zamiast modelu: czego brakuje i jak to uzupełnić. */
function bramka() {
  const ekran = document.querySelector<HTMLElement>('#budynek .ekran');
  if (!ekran) return;
  const ok = gotowe();
  ekran.classList.toggle('zamkniety', !ok);
  id('pliki').hidden = !ok;
  const stara = document.getElementById('bramka');
  if (ok) return stara?.remove();
  const trwa = kroki.limity === 'trwa';
  const zakazane = zakaz();
  const nowa = el(
    'div',
    { id: 'bramka' },
    el(
      'h3',
      {},
      zakazane ? 'Uchwała zakazuje tu budynków' : trwa ? 'Czekam na limity z uchwały' : 'Najpierw limity z planu',
    ),
    zakazane
      ? el(
          'p',
          {},
          el('q', {}, zakazane),
          ' Przeczytaj cały zapis w arkuszu wyżej i sprawdź, czy dotyczy całej działki.',
        )
      : trwa
        ? el('p', {}, 'Budynek pojawi się sam, gdy je odczytam.')
        : el(
            'p',
            {},
            b.plan?.jest
              ? 'Działkę obejmuje plan miejscowy, ale nie znam jego limitów. '
              : 'Nie wiadomo, czy działkę obejmuje plan miejscowy. ',
            'Bez nich każda liczba metrów byłaby zgadywaniem: plan może tu dopuszczać dwa piętra albo sam trawnik.',
          ),
    !trwa &&
      !zakazane &&
      el('p', {}, 'Podaj symbol terenu w arkuszu wyżej albo wpisz obok choć jeden limit z uchwały.'),
    el(
      'button',
      {
        class: 'guzik',
        type: 'button',
        click: () => {
          b.mimoTo = true;
          bramka();
          podstawa();
          licz();
        },
      },
      zakazane ? 'Pokaż mimo zakazu' : 'Pokaż mimo to, bez limitów z planu',
    ),
  );
  if (stara) stara.replaceWith(nowa);
  else ekran.prepend(nowa);
}

/** Ramka tak wysoka jak widok w środku. */
function dopasuj(m: HTMLIFrameElement) {
  const a = m.contentDocument?.getElementById('arkusz');
  if (!a) return;
  const ustaw = () => {
    m.style.height = `${Math.ceil(a.getBoundingClientRect().height) + 2}px`;
  };
  new ResizeObserver(ustaw).observe(a);
  ustaw();
}

/** Jedno zdanie o tym, skąd są limity. Wynik na założeniach nie może wyglądać tak samo jak wynik z planu. */
function podstawa() {
  const p = id('podstawa');
  const skad = new Set([...Object.values(b.wartosci), ...Object.values(b.reguly)].map((w) => w?.skad));
  const opis = !saWazne()
    ? b.mimoTo
      ? 'Bez limitów z planu to tylko geometria działki i przepisy techniczne. Nie podejmuj na tej podstawie decyzji.'
      : b.plan?.jest === false
        ? 'Nie ma tu planu, więc limity ustali decyzja o warunkach zabudowy. Ten wynik to sama geometria i przepisy techniczne: wpisz limity podobne do sąsiednich budynków.'
        : ''
    : skad.has('Twoje')
      ? 'Policzone z limitami, które podajesz.'
      : skad.has('uchwała')
        ? `Limity z uchwały dla terenu ${b.limity?.symbol ?? ''}. Kliknij „z uchwały”, żeby zobaczyć zapis.`
        : `Limity z planu ogólnego (${b.plan?.ogolny?.opis ?? ''}). To górna granica: gmina w decyzji WZ może pozwolić na mniej.`;
  p.className = saWazne() ? '' : 'ostrzezenie';
  p.textContent = opis;
  p.hidden = !opis;
  const o = document.getElementById('zly-teren');
  const zakazane = zakaz();
  const symbol = b.limity?.symbol ?? b.plan?.symbol;
  const tekst = zakazane
    ? `Uchwała zakazuje tu budynków: „${zakazane}”`
    : (b.limity?.ostrzezenie ??
      b.plan?.ostrzezenie ??
      (pasujeDoSymbolu(symbol, b.zabudowa) === false
        ? `Symbol ${symbol} zwykle nie dopuszcza takiej zabudowy. Zanim uwierzysz w wynik, przeczytaj w uchwale przeznaczenie terenu.`
        : ''));
  if (o) {
    o.textContent = tekst ?? '';
    o.hidden = !tekst;
  }
}

function parametry(): Parametry {
  const v = (k: Limit) => b.wartosci[k]?.v;
  const uslugowa = ['biurowa', 'handlowa', 'magazynowa'].includes(b.zabudowa);
  const p: Parametry = {
    zabudowa: b.zabudowa,
    intensywnosc: v('intensywnosc') || undefined,
    zabudowa_proc: v('zabudowa_proc') || undefined,
    zielen_proc: v('zielen_proc'),
    wysokosc: v('wysokosc') || undefined,
    kondygnacje: v('kondygnacje') ? Math.round(v('kondygnacje') as number) : undefined,
    ...(uslugowa ? { parking_100m2: v('parking') } : { parking: v('parking') }),
    linia_zabudowy: v('linia_zabudowy'),
    parkowanie: b.parkowanie,
    ...Object.fromEntries(
      (Object.entries(b.reguly) as [Regula, { v: WartoscReguly }][])
        .filter(
          ([k]) =>
            REGULY[k].dla === 'wszystko' ||
            (REGULY[k].dla === 'domy') === !(uslugowa || b.zabudowa === 'wielorodzinna'),
        )
        .map(([k, w]) => [k, w.v]),
    ),
    istniejace: b.istniejace,
  };
  return Object.fromEntries(Object.entries(p).filter(([, x]) => x !== undefined)) as unknown as Parametry;
}

/** Limity z pól formularza razem z tym, czego się nie wpisuje: minimami z uchwały i rysunkiem planu. */
function wszystkieUstalenia(): Ustalenia {
  const strefa = b.plan && strefaPlanu(b.plan, b.limity?.symbol ?? b.plan.symbol);
  return { ...ustalenia(parametry()), ...b.minima, ...(strefa ? { strefa } : {}) };
}

let robotnik: Worker | null = null;
let zegar: ReturnType<typeof setTimeout> | undefined;
/** Zmiana limitu przerywa poprzednie liczenie: stary wynik i tak byłby do wyrzucenia. */
function licz(opoznienie = 0) {
  clearTimeout(zegar);
  zegar = setTimeout(() => {
    bramka();
    if (!b.teren || !gotowe()) {
      robotnik?.terminate();
      return krok('model', kroki.limity === 'trwa' ? 'czeka' : 'brak');
    }
    robotnik?.terminate();
    robotnik = new Worker(new URL('licz.js', import.meta.url), { type: 'module' });
    const mojNr = ++nr;
    const napis = document.getElementById('liczenie');
    if (napis) napis.textContent = 'Układam budynek…';
    krok('model', 'trwa');
    robotnik.onmessage = (e: MessageEvent<Wynik>) => {
      if (e.data.nr !== mojNr) return;
      robotnik?.terminate();
      robotnik = null;
      if (e.data.blad || !e.data.scena) {
        if (napis) napis.textContent = e.data.blad ?? 'Nie udało się policzyć.';
        krok('model', 'brak');
        return;
      }
      if (napis) napis.textContent = '';
      b.scena = e.data.scena;
      krok('model', 'jest');
      pokazScene();
      pokazPozostale(e.data.pozostale ?? []);
    };
    robotnik.onerror = () => {
      if (napis) napis.textContent = 'Ta przeglądarka nie uruchomiła obliczeń. Spróbuj w nowszej.';
      krok('model', 'brak');
    };
    robotnik.postMessage({
      nr: mojNr,
      teren: b.teren,
      parametry: naChlonnosc(parametry(), wszystkieUstalenia()),
      zrodlo: b.limity?.stan === 'jest' ? `uchwała, teren ${b.limity.symbol}` : undefined,
    } satisfies Zlecenie);
  }, opoznienie);
}

function pokazScene() {
  const okno = document.querySelector<HTMLIFrameElement>('#model')?.contentWindow as
    | (Window & { pokazScene?: (s: Scena) => void })
    | null;
  if (b.scena && okno?.pokazScene) okno.pokazScene(b.scena);
  for (const g of document.querySelectorAll<HTMLButtonElement>('#pliki button'))
    g.disabled = !b.scena?.warianty.some((w) => !w.dzis);
}

function pokazPozostale(l: NonNullable<Wynik['pozostale']>) {
  const p = document.getElementById('pozostale');
  if (!p) return;
  p.hidden = !l.length;
  p.textContent = l.length
    ? `Model pokazuje największą część terenu. Pozostałe, liczone osobno: ${l.map((x) => `${x.nazwa} (${pl(x.powierzchnia)} m² działki): ${x.uzytkowa ? `${pl(x.uzytkowa)} m²` : 'nic się nie mieści'}`).join('; ')}.`
    : '';
}

const PLIKI: [string, string][] = [
  ['raport.pdf', 'Raport PDF'],
  ['koncepcja.dxf', 'Rysunek CAD (DXF)'],
  ['koncepcja.ifc', 'Model BIM (IFC)'],
  ['model-3d.html', 'Model 3D w pliku'],
];
async function pobierz(nazwa: string, guzik: HTMLButtonElement) {
  if (!b.scena || !b.teren) return;
  const bylo = guzik.textContent;
  guzik.disabled = true;
  guzik.textContent = 'Przygotowuję…';
  try {
    let dane: Blob;
    if (nazwa === 'koncepcja.dxf') dane = new Blob([dxfKoncepcji(b.scena) as BlobPart], { type: 'image/vnd.dxf' });
    else {
      const r = await fetch(`${API}plik`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          dzialka: b.teren.nazwa,
          parametry: parametry(),
          dodatkowe: b.minima,
          plik: nazwa,
          ...(b.limity?.stan === 'jest' ? { uchwala: { symbol: b.limity.symbol, url: b.limity.url } } : {}),
        }),
      });
      if (!r.ok)
        throw new Error(
          ((await r.json().catch(() => null)) as { blad?: string } | null)?.blad ?? 'Serwer nie odpowiedział.',
        );
      dane = await r.blob();
    }
    const url = URL.createObjectURL(dane);
    el('a', { href: url, download: `${b.teren.ewid[0]?.id.replace(/[^\w.-]/g, '-') ?? 'dzialka'}-${nazwa}` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    guzik.textContent = bylo;
  } catch (e) {
    guzik.textContent = bylo;
    const miejsce = id('pliki');
    miejsce.querySelector('.ostrzezenie')?.remove();
    miejsce.append(el('p', { class: 'ostrzezenie', role: 'alert' }, (e as Error).message));
  } finally {
    guzik.disabled = false;
  }
}

// ── Wyszukiwanie ────────────────────────────────────────────────────────────────────────────────────────

function obsluz(c: CzescBadania) {
  switch (c.c) {
    case 'kolejka':
      stan.replaceChildren(el('span', {}, `Dużo osób sprawdza teraz działki. Przed Tobą: ${c.przed}.`));
      break;
    case 'kandydaci':
      stan.replaceChildren(
        el('p', {}, `${c.opis}. Wybierz właściwą:`),
        el(
          'ul',
          { class: 'kandydaci' },
          ...c.lista.map((k) =>
            el(
              'li',
              {},
              el(
                'button',
                {
                  type: 'button',
                  click: () => {
                    pole.value = k.id;
                    void szukaj(k.id);
                  },
                },
                k.id,
              ),
              ` ${k.gdzie}`,
            ),
          ),
        ),
      );
      break;
    case 'teren':
      pokazTeren(c);
      break;
    case 'plan':
      pokazPlan(c);
      break;
    case 'limity':
      pokazLimity(c);
      break;
    case 'zagrozenia':
      pokazZagrozenia(c);
      break;
    case 'blad':
      blad(c.blad);
      break;
    case 'koniec':
      break;
  }
}

function blad(tekst: string) {
  if (!b.teren) stan.replaceChildren(el('p', { class: 'ostrzezenie', role: 'alert' }, tekst));
  else stan.append(el('p', { class: 'ostrzezenie', role: 'alert' }, tekst));
}

let przerwij: AbortController | null = null;
async function szukaj(q: string) {
  przerwij?.abort();
  przerwij = new AbortController();
  robotnik?.terminate();
  const mojNr = ++nr;
  b = noweBadanie(mojNr);
  kroki = { teren: 'trwa', plan: 'czeka', limity: 'czeka', zagrozenia: 'czeka', model: 'czeka' };
  wynik.hidden = true;
  wynik.replaceChildren();
  stan.hidden = false;
  krok('teren', 'trwa');
  try {
    const r = await fetch(`${API}dzialka`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ q }),
      signal: przerwij.signal,
    });
    if (!r.ok || !r.body) {
      const t = await r.text();
      let powod = t;
      try {
        powod = (JSON.parse(t) as { blad?: string }).blad ?? t;
      } catch {
        /* zwykły tekst */
      }
      return blad(
        r.status === 404 || !powod
          ? 'Sprawdzanie na stronie jest chwilowo wyłączone. Działa w czacie po podłączeniu Działkowca.'
          : powod,
      );
    }
    const czytnik = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let reszta = '';
    for (;;) {
      const { value, done } = await czytnik.read();
      if (b.nr !== mojNr) return;
      reszta += value ?? '';
      const linie = reszta.split('\n');
      reszta = linie.pop() ?? '';
      for (const l of linie) if (l) obsluz(JSON.parse(l) as CzescBadania);
      if (done) break;
    }
  } catch (e) {
    if ((e as Error).name !== 'AbortError' && b.nr === mojNr)
      blad('Połączenie z serwerem zostało przerwane. Spróbuj jeszcze raz.');
  }
}

formularz.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = pole.value.trim();
  if (q) void szukaj(q);
});
for (const g of document.querySelectorAll<HTMLButtonElement>('#proby button'))
  g.addEventListener('click', () => {
    pole.value = g.dataset.q ?? '';
    void szukaj(pole.value);
  });
const zAdresu = () => {
  try {
    return decodeURIComponent(location.hash.slice(1));
  } catch {
    return '';
  }
};
if (zAdresu()) {
  pole.value = zAdresu();
  void szukaj(pole.value);
}
