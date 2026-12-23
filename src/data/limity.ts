import type { Zabudowa } from '../engine/typy.js';
import {
  cyframi,
  NAZWANY_TEREN,
  naglowek,
  pl,
  poziom,
  WYJATEK,
  type WyciagUchwaly,
  wZakresie,
  wzorSymbolu,
  ZACZYNA_SYMBOLEM,
} from './uchwala.js';

export type PoleLimitu =
  'intensywnosc' | 'zabudowa' | 'zabudowaM2' | 'zielen' | 'wysokosc' | 'kondygnacje' | 'parking' | 'minDzialka';

/** Limit odczytany z tekstu uchwały, zawsze ze zdaniem, z którego pochodzi. */
export interface OdczytanyLimit {
  pole: PoleLimitu;
  /** Udziały jako ułamki, reszta w metrach, metrach kwadratowych albo sztukach. */
  wartosc: number;
  cytat: string;
  /** Inne wartości tego samego limitu w zapisach terenu: powód, żeby zajrzeć do uchwały. */
  inne?: number[];
}

export interface OdczytLimitow {
  limity: OdczytanyLimit[];
  /** Zasady, które obowiązują tylko w strefie wyznaczonej na rysunku planu. */
  wStrefie: OdczytanyLimit[];
}

interface Punkt {
  tekst: string;
  /** Punkty nadrzędne od najbliższego: „2) wskaźnik intensywności zabudowy:” dla „a) w terenie MW.1: 0,1–1,6”. */
  nad: string[];
}

const jedenWiersz = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Wyliczenie z uchwały jako lista punktów; każdy pamięta, co było nad nim. */
function punkty(tresc: string): Punkt[] {
  const wezly: { n: number; tekst: string; nad: number[] }[] = [];
  let stos: number[] = [];
  for (const l of cyframi(tresc).split('\n')) {
    const n = /^\s*[-–•]\s/.test(l) ? 4 : poziom(l);
    const ostatni = wezly.at(-1);
    if (n === 9 && ostatni) {
      ostatni.tekst += ` ${l}`;
      continue;
    }
    stos = stos.filter((i) => (wezly[i]?.n ?? 9) < n);
    wezly.push({ n, tekst: l, nad: [...stos].reverse() });
    stos.push(wezly.length - 1);
  }
  return wezly.map((w) => ({ tekst: jedenWiersz(w.tekst), nad: w.nad.map((i) => jedenWiersz(wezly[i]?.tekst ?? '')) }));
}

/** Liczba z miejscem w tekście: obok niej stoi to, czego dotyczy. */
interface Trafienie {
  v: number;
  od: number;
  do: number;
}
const liczby = (t: string, jednostka: string): Trafienie[] =>
  [...t.matchAll(new RegExp(`(?<![\\p{L}\\d.,/§])(\\d{1,5}(?:[.,]\\d{1,3})?)\\s*${jednostka}`, 'giu'))]
    .map((m) => ({
      v: Number((m[1] as string).replace(',', '.')),
      od: m.index,
      do: m.index + m[0].length,
      goly: !/[^\d.,\s]/.test(m[0]),
    }))
    // „9MW” i „§ 7 ust. 6” to nie wartości.
    .filter(
      (x) =>
        !(
          x.goly &&
          (/^[ .-]?\p{Lu}/u.test(t.slice(x.do)) || /(?:§|ust\.|pkt|lit\.|art\.|nr|poz\.)\s*$/i.test(t.slice(0, x.od)))
        ),
    );

const MIESZKANIA = pl(/mieszkaln|mieszkaniow/i);
const USLUGI = pl(/usług|biur|handl|sprzedaż/i);
const PRODUKCJA = pl(/produkc|magazyn|skład(?!\w*się)|\bhal[aei]?\b|logisty/i);
const TYPY_DOMOW: Partial<Record<Zabudowa, RegExp>> = {
  jednorodzinna: /woln[oy]\s?-?stoj/i,
  blizniacza: /bliźnia/i,
  szeregowa: /szereg|grupow/i,
};

/** Czy zapis dotyczy tej zabudowy: 3 = wprost, 2 = mieszkań w ogóle, 1 = wszystkiego, 0 = czegoś innego. */
function trafnosc(t: string, z: Zabudowa): number {
  if (z === 'magazynowa') return PRODUKCJA.test(t) ? 3 : MIESZKANIA.test(t) || USLUGI.test(t) ? 0 : 1;
  if (z === 'biurowa' || z === 'handlowa') return USLUGI.test(t) ? 3 : MIESZKANIA.test(t) || PRODUKCJA.test(t) ? 0 : 1;
  const wielo = /wielorodzinn/i.test(t);
  const jedno = /jednorodzinn/i.test(t);
  if (z === 'wielorodzinna')
    return wielo ? 3 : jedno ? 0 : MIESZKANIA.test(t) ? 2 : USLUGI.test(t) || PRODUKCJA.test(t) ? 0 : 1;
  const typ = Object.entries(TYPY_DOMOW).filter(([, r]) => r.test(t));
  if (typ.length) return typ.some(([k]) => k === z) ? 3 : 0;
  return jedno ? 3 : wielo ? 0 : MIESZKANIA.test(t) ? 2 : USLUGI.test(t) || PRODUKCJA.test(t) ? 0 : 1;
}

/** Obiekty, których limity łatwo pomylić z limitem budynku. */
const DODATKI = pl(
  /altan|\bwiat[aęy ]|garaż|gospodarcz|mał\w+ architekt|ogrodz|nośnik|reklam|szyld|maszt|infrastruktur|sport|budowli|odpad|śmietnik|kiosk|sieci|anten|n\. ?p\. ?m|nad poziom\w* morza|okap|gzyms|attyk|cokoł|parteru|jednej kondygnacji|akcent|dominant|istniejąc\w+ (?:budyn|obiekt)|lukarn|komin|tymczasow|emitor|inn\w+ niż|pozostał\w+ (?:budynk|obiekt)|nie ?będąc\w* budynk|stanie istniejąc|portiern|łącznik|parterow|części\w* budynk|(?:przeznaczeni\w*|funkcji) (?:dopuszczaln|uzupełniając)/i,
);
/** Dalej w zdaniu są wyjątki i warunki dodatkowe, a nie sam limit. */
const WYJATEK_OD = pl(
  /(?:,\s*|\s)(?:z[ae]?\s+)?(?:wyjątkiem|wyłączeniem)|,?\s+oprócz\s|,?\s+(?:przy czym|z tym,? że|z zastrzeżeniem|w tym(?! wysokość)|z czego|o ile|chyba że)\s|,?\s+nie dotyczy\s/i,
);
const NIE_USTALA = pl(/nie (?:ustala|określa|wyznacza|wprowadza) się|nie występuje potrzeba|bez ograniczeń/i);
/** Metry, które nie są wysokością: „12 m, w odległości 4 m od granicy”. */
const INNY_WYMIAR = pl(/(?:odległoś|szerokoś|długoś|głębokoś|promieni|średnic|pasie|rzędn)\w*\s*[^\d]{0,40}$/i);
/** „Na działkach większych niż 900 m²” mówi, kiedy limit obowiązuje, a nie ile wynosi. */
const WARUNEK = pl(/dział\w+ (?:budowlan\w+ )?(?:o powierzchni |większ|mniejsz|powyżej|poniżej|do |od )[^\d]{0,40}$/i);
const STREFA = pl(/(?:^|\s)(?:w|dla|na obszarze|w granicach|w obrębie|w zasięgu)\s+(?:\w+\s+){0,2}stref\w*/i);
const MINIMUM = pl(
  /(?:min\.|minimum|minimaln\w*|co najmniej|mniejsz\w* niż|niższ\w* niż|mniej niż|poniżej|\bod)\s*[^\d]{0,40}$/i,
);
const MAKSIMUM = pl(
  /(?:maks?\.|max\s?\.?|maksimum|maksymaln\w*|co najwyżej|najwyżej|większ\w* niż|wyższ\w* niż|więcej niż|(?<!\w)przekr(?:acza|oczy)\w{0,2}(?!\w)|przewyższ\w+|\bdo)\s*[^\d]{0,40}$/i,
);

/**
 * Dzieli tekst między dwiema liczbami na słowa o poprzedniej i o następnej. „12 m dla domów, 5 m…” kończy się
 * przecinkiem, więc całość opisuje 12 m; „9 m, wysokość wiat – 5 m” od przecinka się zaczyna, więc opisuje 5 m.
 */
function podziel(luka: string, pierwsza: boolean, ostatnia = false): [string, string] {
  if (pierwsza) return ['', luka];
  if (/^\s*[,;.]/.test(luka)) return ['', luka];
  // Przecinek w wyliczeniu symboli („U33, U34, U43”) nie kończy zdania.
  if (ostatnia) return [luka.split(/;|,(?!\s*\d{0,3}[.\s]?[A-ZŁŚŻ]{1,5}[a-z]{0,2}[.\d\s,;)/-])/)[0] ?? '', ''];
  if (/[,;]\s*$/.test(luka)) return [luka, ''];
  const i = Math.max(luka.lastIndexOf(','), luka.lastIndexOf(';'));
  return i < 0 ? ['', luka] : [luka.slice(0, i), luka.slice(i)];
}

/** Tabela po wyjęciu z PDF-a to ciąg liczb bez wierszy i kolumn. Zgadywanie, która jest czyja, zostawiamy człowiekowi albo czatowi. */
const tabela = (t: string): boolean => t.length > 700 && (t.match(/\d+(?:[.,]\d+)?/g)?.length ?? 0) > t.length / 28;

const INNY_LIMIT = pl(/intensywnoś|biologicznie|powierzchni\w* zabudow|wysokoś|kondygnacj|miejsc|stanowisk/i);
/** „4) maksymalną wysokość: a) dla budynków mieszkalnych: – w terenach MW.1–MW.9: 16 m”: szukane słowo bywa dwa piętra wyżej. */
function nadTerminem(nad: string[], termin: RegExp): string {
  for (const [i, n] of nad.slice(0, 3).entries()) {
    if (n.length > 260) return '';
    if (termin.test(n))
      return /\d\s*%|\d[.,]\d/.test(n)
        ? ''
        : nad
            .slice(0, i + 1)
            .reverse()
            .join(' ');
    if (!/[:–-]\s*$/.test(n) || INNY_LIMIT.test(n)) return '';
  }
  return '';
}

interface Kandydat extends Trafienie {
  cytat: string;
  /** Słowa przy tej liczbie: „dla dachów płaskich”, „wysokość budynków”. */
  kontekst: string;
  waga: number;
  strefa: boolean;
}

/**
 * Odczytuje limity z wyciągu uchwały (`wyciagZUchwaly`), w którym są już tylko zapisy jednego terenu.
 * Czego nie da się odczytać jednoznacznie, tego nie ma w wyniku.
 */
export function limityZTekstu(
  w: Pick<WyciagUchwaly, 'czesci' | 'znaleziono'>,
  zabudowa: Zabudowa,
  symbol = '',
): OdczytLimitow {
  const wzor = symbol ? wzorSymbolu(symbol) : null;
  const moj = (t: string) => !!wzor && (wzor.test(t) || wZakresie(t, symbol));
  const obcy = (t: string) => (NAZWANY_TEREN.test(t) || ZACZYNA_SYMBOLEM.test(t)) && !moj(t) && !WYJATEK.test(t);
  const lista = w.czesci.flatMap(({ tekst, oTerenie }) => {
    // W paragrafie z wieloma terenami (na przykład w tabeli) limit bez wskazanego terenu może być cudzy.
    const wspolny = !oTerenie || !symbol || moj(naglowek(tekst));
    return punkty(tekst).filter((p) => {
      if (tabela(p.tekst) || /należy (?:przez to )?rozumieć/i.test(p.tekst)) return false;
      const drabina = [p.tekst.slice(0, 320), ...p.nad];
      return !(symbol && drabina.some(obcy)) && (wspolny || drabina.some(moj));
    });
  });

  /** Zapis bez wyjątku albo sam wyjątek, gdy mówi właśnie o tym terenie: „16 m, z wyjątkiem terenu MW.3: 12 m”. */
  const bezWyjatku = (t: string): string => {
    const m = WYJATEK_OD.exec(t);
    if (!m) return t;
    const [przed, po] = [t.slice(0, m.index), t.slice(m.index)];
    if (/wyjątkiem|wyłączeniem|oprócz|nie dotyczy/i.test(m[0]) && /\d/.test(po) && NAZWANY_TEREN.test(po) && moj(po))
      return po;
    return /\d/.test(przed.replace(/^\S+[).]/, '')) ? przed : t;
  };

  /** Liczby przy szukanym terminie, każda ze słowami, które jej dotyczą („garaży – 5 m”, „5 m dla garaży”). */
  const znajdz = (
    termin: RegExp,
    jednostka: string,
    zakres: [number, number],
    rodzaj: 'gora' | 'dol',
    skad: 'po' | 'przed' | 'caly' = 'po',
  ): Kandydat[] =>
    lista.flatMap((p): Kandydat[] => {
      const wlasny = termin.exec(p.tekst);
      const rodzic = wlasny ? '' : nadTerminem(p.nad, termin);
      const zGory = !wlasny && !!rodzic;
      if ((!wlasny && !zGory) || p.nad.some((n) => n.length < 260 && !NAZWANY_TEREN.test(n) && DODATKI.test(n)))
        return [];
      const caly = bezWyjatku(p.tekst);
      const poczatek = wlasny ? Math.min(wlasny.index, caly.length) : 0;
      const t = skad === 'przed' ? caly.slice(0, poczatek) : skad === 'caly' ? caly : caly.slice(poczatek);
      if (NIE_USTALA.test(t.slice(0, 160))) return [];
      // „Wiat, dla których ustala się maksymalną wysokość 5 m”: o czym mowa, stoi przed szukanym słowem.
      if (
        skad === 'po' &&
        DODATKI.test(
          (
            caly
              .slice(0, poczatek)
              .split(/[;.]\s/)
              .at(-1) ?? ''
          ).slice(-200),
        )
      )
        return [];
      const wszystkie = liczby(t, jednostka);
      const nadrzedne = p.nad.filter((n) => n.length < 260 && /:\s*$/.test(n)).join(' ');
      const wStrefach = p.nad.some((n) => STREFA.test(n)) || STREFA.test(caly.slice(0, poczatek));
      return wszystkie.flatMap((q, i): Kandydat[] => {
        if (q.v < zakres[0] || q.v > zakres[1]) return [];
        const przed = t.slice(wszystkie[i - 1]?.do ?? 0, q.od);
        const kontekst = `${podziel(przed, i === 0)[1]}${podziel(t.slice(q.do, wszystkie[i + 1]?.od), false, !wszystkie[i + 1])[0]}`;
        if (symbol && NAZWANY_TEREN.test(kontekst) && !moj(kontekst)) return [];
        if (DODATKI.test(kontekst) || INNY_WYMIAR.test(przed) || WARUNEK.test(przed)) return [];
        // Pierwsza liczba zakresu „0,1–1,6” to minimum.
        const minTu = MINIMUM.test(przed) || /^\s*(?:[-–—÷]|do)\s*\d/.test(t.slice(q.do));
        const maksTu = MAKSIMUM.test(przed);
        const czolo = `${zGory ? rodzic : ''} ${caly.slice(0, poczatek)} ${i === 0 ? przed : ''}`;
        // „Nie może być niższa niż: a) w terenie 1UM – 25 m”: kierunek limitu stoi w punkcie nadrzędnym.
        const koniecRodzica = zGory ? `${rodzic.replace(/[:\s]+$/, '')} ` : '';
        const minCzolo = /minimaln|\bmin\./i.test(czolo) || MINIMUM.test(koniecRodzica);
        const maksCzolo = /maksymaln|\bmaks?\./i.test(czolo) || MAKSIMUM.test(koniecRodzica);
        if (rodzaj === 'gora' && (minTu || (!maksTu && minCzolo && !maksCzolo))) return [];
        if (rodzaj === 'dol' && maksTu && !minTu && !minCzolo) return [];
        const wprost = trafnosc(kontekst, zabudowa);
        const oCzym = wprost !== 1 ? wprost : trafnosc(`${zGory ? rodzic : ''} ${nadrzedne}`, zabudowa);
        return [
          {
            ...q,
            kontekst: `${przed}${kontekst}`,
            // Najpierw rodzaj zabudowy, potem wymieniony teren, na końcu to, czy punkt od tego limitu się zaczyna.
            waga: oCzym && oCzym * 4 + (moj(kontekst) ? 2 : 0) + (zGory || poczatek < 45 ? 1 : 0),
            // „25 m, a w strefie obniżonej wysokości 16 m”: strefy dotyczy tylko druga liczba.
            strefa: wStrefach || STREFA.test(przed) || (i === wszystkie.length - 1 && STREFA.test(t.slice(q.do))),
            cytat: jedenWiersz(`${wlasny ? '' : rodzic} ${p.tekst}`)
              .replace(/^\S{1,4}[).]\s*/, '')
              .slice(0, 260),
          },
        ];
      });
    });

  const limity: OdczytanyLimit[] = [];
  const wStrefie: OdczytanyLimit[] = [];
  /** Najtrafniejszy zapis; przy kilku równie trafnych ten, który bardziej ogranicza. Pozostałe wartości zostają jako `inne`. */
  const dodaj = (pole: PoleLimitu, k: Kandydat[], ostrzejszy: 'mniejszy' | 'wiekszy', dzielnik = 1): boolean => {
    const wybierz = (z: Kandydat[]): OdczytanyLimit | undefined => {
      const naj = Math.max(0, ...z.map((x) => x.waga));
      if (!naj) return undefined;
      const rowne = z.filter((x) => x.waga === naj).sort((a, b) => (ostrzejszy === 'mniejszy' ? a.v - b.v : b.v - a.v));
      const [x] = rowne as [Kandydat];
      const inne = [...new Set(rowne.map((y) => y.v))].filter((v) => v !== x.v).map((v) => v / dzielnik);
      return { pole, wartosc: x.v / dzielnik, cytat: x.cytat, ...(inne.length ? { inne } : {}) };
    };
    const wszedzie = wybierz(k.filter((x) => !x.strefa));
    const strefowy = wybierz(k.filter((x) => x.strefa));
    if (wszedzie) limity.push(wszedzie);
    if (strefowy && strefowy.wartosc !== wszedzie?.wartosc) wStrefie.push(strefowy);
    return !!wszedzie;
  };

  const BEZ_JEDNOSTKI = '(?![\\d%]|[.,]\\d|\\s*(?:%|m\\b|m²|m2|kondyg|miejsc|proc|°|stop))';
  const intensywnosci = znajdz(
    pl(/intensywnoś\w*(?: \w+){0,2}? zabudowy|wskaźnik\w* intensywnoś\w*/i),
    BEZ_JEDNOSTKI,
    [0.02, 15],
    'gora',
  );
  // Silnik liczy intensywność nadziemną, więc gdy plan podaje obie, ta jest właściwa.
  const nadziemne = intensywnosci.filter((k) => /nadziemn/i.test(k.cytat));
  dodaj('intensywnosc', nadziemne.length ? nadziemne : intensywnosci, 'mniejszy');

  /** Udział zapisany w procentach albo ułamkiem: „30%”, „0,30”. */
  const udzialy = (termin: RegExp, rodzaj: 'gora' | 'dol', skad: 'po' | 'przed'): Kandydat[] => {
    const wProc = znajdz(termin, '(?:%|proc)', [0.5, 100], rodzaj, skad);
    if (wProc.length) return wProc;
    return znajdz(termin, BEZ_JEDNOSTKI, [0.005, 0.95], rodzaj, skad).map((k) => ({
      ...k,
      v: Math.round(k.v * 1e4) / 100,
    }));
  };
  const BIO = pl(/biologicznie[ -]czynn\w*/i);
  const zielen = udzialy(BIO, 'dol', 'po');
  // „Co najmniej 30% powierzchni działki należy przeznaczyć na teren biologicznie czynny”.
  dodaj('zielen', zielen.length ? zielen : udzialy(BIO, 'dol', 'przed'), 'wiekszy', 100);

  // „Do 40% powierzchni zabudowy” mówi o usługach w parterze; limit ma liczbę dopiero po tych słowach.
  const ZABUDOWA = pl(/(?:powierzchni\w*|wskaźnik\w*|procent\w*) (?:terenu )?(?:zabudowy|zabudowan\w+)(?! usług)/i);
  dodaj('zabudowa', udzialy(ZABUDOWA, 'gora', 'po'), 'mniejszy', 100);
  // „Dla budynków o powierzchni zabudowy do 500 m² wystarczą miejsca przy ulicy” to warunek, a nie limit.
  dodaj(
    'zabudowaM2',
    znajdz(pl(/(?<!o )powierzchni\w* zabudowy/i), '(?:m²|m2|m kw)', [30, 100_000], 'gora').filter(
      (k) => !/miejsc|postojow|parking/i.test(k.cytat),
    ),
    'mniejszy',
  );

  const WYSOKOSC = pl(/wysokoś\w*|wymiar\w* pionow\w*/i);
  const wysokosci = znajdz(WYSOKOSC, 'm(?![²2\\p{L}\\d])', [3, 200], 'gora');
  // Narzędzie rysuje dach płaski, a ten ma często własny, niższy limit. „Wysokość zabudowy 21 m, w tym budynków 16 m”:
  // pierwsza liczba obejmuje kominy i maszty, więc dla budynku wiąże druga.
  const wezsze = [/płaski/i, /wysokoś\S* budynk/i]
    .map((r) => wysokosci.filter((k) => r.test(k.kontekst)))
    .find((k) => k.some((x) => x.waga >= Math.max(...wysokosci.map((y) => y.waga)) - 1));
  dodaj('wysokosc', wezsze ?? wysokosci, 'mniejszy');
  const KONDYGNACJE = pl(/wysokoś\w*|kondygnacj\w*/i);
  dodaj(
    'kondygnacje',
    [
      ...znajdz(KONDYGNACJE, 'kondygn\\p{L}*(?! podziemn)', [2, 60], 'gora', 'caly'),
      ...znajdz(
        pl(/(?:liczb\w+|ilość) kondygnacj\w*(?: nadziemn\w+)?/i),
        '(?![\\d%]|[.,]\\d|\\s*(?:%|m\\b|m²|m2|miejsc|kondyg))',
        [1, 60],
        'gora',
      ),
    ],
    'mniejszy',
  );
  if (TYPY_DOMOW[zabudowa])
    dodaj(
      'minDzialka',
      znajdz(
        pl(
          /(?:now\w+ )?wydziel\w+ dział\w+|dział\w+ (?:budowlan\w+ )?(?:now\w+ )?wydziel\w+|powierzchni\w* (?:now\w+ )?(?:wydziel\w+ )?dział\w+ budowlan\w+/i,
        ),
        '(?:m²|m2|m kw)',
        [100, 20_000],
        'dol',
      ),
      'wiekszy',
    );
  const parking = miejsca(lista, zabudowa);
  // Bez paragrafu o tym terenie zostają tylko zasady parkowania, bo te są wspólne dla całego planu.
  if (symbol && !w.znaleziono) return { limity: parking ? [parking] : [], wStrefie: [] };
  if (parking) limity.push(parking);
  return { limity, wStrefie };
}

/** Miejsca postojowe: na mieszkanie albo dom, a dla usług i produkcji na 100 m². */
function miejsca(lista: Punkt[], z: Zabudowa): OdczytanyLimit | undefined {
  const MIEJSCE = '(?:miejsc\\p{L}*|stanowisk\\p{L}*|m\\. ?p\\.)';
  const LICZBA = '(\\d{1,3}(?:[.,]\\d{1,2})?)';
  const sztuk = (t: string, od: string): number | undefined => {
    const m =
      new RegExp(
        `${LICZBA}\\s*(?:stał\\p{L}+ )?${MIEJSCE}(?:\\s+[\\p{L}\\d]+){0,8}?\\s*(?:na|/|przypadając\\p{L}+ na|dla)\\s*(?:1|jed\\p{L}+|każd\\p{L}+(?: 1)?)?\\s*${od}`,
        'iu',
      ).exec(t) ??
      // Tabela: „na każde 1 mieszkanie 1,5”.
      new RegExp(`na (?:każd\\p{L}+ )?(?:1|jed\\p{L}+) ${od}\\p{L}*\\D{0,12}${LICZBA}`, 'iu').exec(t);
    return m ? Number((m[1] as string).replace(',', '.')) : undefined;
  };
  const wynik = (v: number, t: string): OdczytanyLimit => ({
    pole: 'parking',
    wartosc: Math.round(v * 100) / 100,
    cytat: t.replace(/^\S{1,4}[).]\s*/, '').slice(0, 260),
  });
  const oMiejscach = lista
    .map((p) => p.tekst)
    .filter((t) => /miejsc|stanowisk|m\. ?p\./i.test(t) && !/rower/i.test(t) && trafnosc(t, z));
  if (z === 'wielorodzinna' || TYPY_DOMOW[z]) {
    for (const t of oMiejscach) {
      const v = sztuk(
        t,
        z === 'wielorodzinna' ? '(?:mieszkani|lokal\\p{L}* mieszkaln)' : '(?:dom|budyn|mieszkani|lokal|segment|dział)',
      );
      if (v === undefined || v > 5) continue;
      // „…oraz dodatkowo 1 miejsce na 10 mieszkań” dla gości.
      const goscie = /dodatkowo\D{0,20}(\d+)\s*miejsc[^.;]{0,40}?na\s+(?:każde\s+)?(\d+)\s*mieszka/i.exec(t);
      return wynik(v + (goscie ? Number(goscie[1]) / Number(goscie[2]) : 0), t);
    }
    return undefined;
  }
  // Biura, handel i magazyny mają w uchwałach osobne wskaźniki; ogólne „usługi” dopiero, gdy własnego nie ma.
  const wlasny = z === 'biurowa' ? /biur/i : z === 'handlowa' ? /handl|sprzedaż/i : /magazyn|skład/i;
  for (const t of [...oMiejscach.filter((x) => wlasny.test(x)), ...oMiejscach.filter((x) => trafnosc(x, z) === 3)]) {
    const m = new RegExp(
      `${LICZBA}\\s*${MIEJSCE}[^.;]{0,80}?(?:na|/)\\s*(?:każde\\s+)?(\\d{1,2} ?\\d{0,3})\\s*(?:m²|m2)`,
      'iu',
    ).exec(t);
    const na100 = m
      ? (Number((m[1] as string).replace(',', '.')) * 100) / Number((m[2] as string).replace(' ', ''))
      : 99;
    if (na100 <= 10) return wynik(na100, t);
  }
  return undefined;
}
