import type { Zabudowa } from '../engine/typy.js';
import { TYPY_DOMOW, trafnosc, USLUGI, zNadrzednego } from './trafnosc.js';
import {
  cyframi,
  NAZWANY_TEREN,
  naglowek,
  oTerenie as naszTeren,
  pietro,
  pl,
  WYJATEK,
  type WyciagUchwaly,
  ZACZYNA_SYMBOLEM,
  ZAKAZ_BUDOWY,
} from './uchwala.js';
import { type OdczytanaZasada, zasadyZPunktow } from './zasady.js';

export type { OdczytanaZasada } from './zasady.js';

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
  /** Dach, poddasze, liczba domów i inne zasady, od których zależy kształt budynku. */
  zasady: OdczytanaZasada[];
  /** Zasady, które obowiązują tylko w strefie wyznaczonej na rysunku planu. */
  wStrefie: OdczytanyLimit[];
  /** Zdanie, które zakazuje stawiania budynków na tym terenie. */
  zakaz?: string;
}

export interface Punkt {
  tekst: string;
  /** Słowa uchwały bez poprawek („III kondygnacje”), do cytatu. */
  zrodlo?: string;
  /** Z paragrafu o tym terenie, a nie z zasad wspólnych dla całego planu. */
  oTerenie?: boolean;
  naglowek?: string;
  /** Punkty nadrzędne od najbliższego: „2) wskaźnik intensywności zabudowy:” dla „a) w terenie MW.1: 0,1–1,6”. */
  nad: string[];
}

const jedenWiersz = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Wyliczenie z uchwały jako lista punktów; każdy pamięta, co było nad nim. */
function punkty(tresc: string): Punkt[] {
  const wezly: { n: number; tekst: string; nad: number[] }[] = [];
  let stos: number[] = [];
  const wiersze = cyframi(tresc).split('\n');
  for (const [nr, l] of wiersze.entries()) {
    const n = pietro(l, wiersze[nr - 1]);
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

/** Obiekty, których limity łatwo pomylić z limitem budynku. */
const DODATKI = pl(
  /przeszkod|lotnicz|obiekt\w*,? o któr\w+ mowa|n\. ?p\. ?t|altan|(?<!\w)wiat(?:[aęy]|ami|ach|om)?(?!\w)|garaż|gospodarcz|mał\w+ architekt|ogrodz|nośnik|reklam|szyld|maszt|infrastruktur|sport|budowli|odpad|śmietnik|kiosk|sieci|anten|urządze\w+ (?:techniczn|budowlan)|latar|n\. ?p\. ?m|nad poziom\w* morza|okap|gzyms|attyk|cokoł|(?<!od poziomu )parteru|jednej kondygnacji|akcent|dominant|istniejąc\w+ (?:budyn|obiekt)|lukarn|komin|tymczasow|emitor|inn\w+ niż|pozostał\w+ (?:budynk|obiekt)|nie ?będąc\w* budynk|stanie istniejąc|(?:obiekt|budynk|zabudow)\w* (?:\w+ )?(?:towarzysząc|pomocnicz|uzupełniając)|portiern|łącznik|parterow|części\w* budynk|(?:przeznaczeni\w*|funkcji) (?:dopuszczaln|uzupełniając)/i,
);
/** Dalej w zdaniu są wyjątki i warunki dodatkowe, a nie sam limit. */
const WYJATEK_OD = pl(
  /(?:,\s*|\s)(?:z[ae]?\s+)?(?:wyjątkiem|wyłączeniem)|,?\s+oprócz\s|,?\s+(?:przy czym|z tym,? że|z zastrzeżeniem|w tym(?! wysokość| \d+(?:[.,]\d+)? ?m? dla)|z czego|o ile|chyba że)\s|,?\s+nie dotyczy\s/i,
);
/** „2 kondygnacje, w tym poddasze użytkowe, do 10 m”: poddasze w środku zdania niczego nie wyłącza. */
const Z_PODDASZEM = pl(
  /,?\s*\(?w tym,?\s+(?:\w+\s+){0,5}?poddasz\w*(?:\s+użytkow\w+)?\)?|,?\s*\(?(?:przy czym,?\s+|z czego\s+|z których\s+)?(?:ostatni|drug|trzeci|czwart|piąt|najwyższ)\w*\s+(?:kondygnacj\w*\s+)?(?:nadziemn\w*\s+)?(?:\w+\s+){0,4}?(?:poddasz\w*(?:\s+użytkow\w+)?|dachu)\)?/gi,
);
const NIE_USTALA = pl(/nie (?:ustala|określa|wyznacza|wprowadza) się|nie występuje potrzeba|bez ograniczeń/i);
/** Metry, które nie są wysokością: „12 m, w odległości 4 m od granicy”. */
const INNY_WYMIAR = pl(/(?:odległoś|szerokoś|długoś|głębokoś|promieni|średnic|pasie|rzędn)\w*\s*[^\d]{0,40}$/i);
/** „Na działkach większych niż 900 m²” mówi, kiedy limit obowiązuje, a nie ile wynosi. */
const WARUNEK = pl(/dział\w+ (?:budowlan\w+ )?(?:o powierzchni |większ|mniejsz|powyżej|poniżej|do |od )[^\d]{0,40}$/i);
const STREFA = pl(
  /(?:^|\s)(?:w|dla|na|na obszarze|w granicach|w obrębie|w zasięgu)\s+(?:(?:\w|\.)+\s+){0,2}(?:stref\w*|jednost\w+ (?:urbanistyczn|struktural|planistyczn)\w*|obszar\w+ (?:\w+ )?chronion\w*)/i,
);
/** „Dopuszcza się zwiększenie powierzchni zabudowy do 90%” to wyjątek pod warunkami, a nie limit terenu. */
const ODSTEPSTWO = pl(/(?:zwiększeni|podwyższeni|obniżeni|zmniejszeni|przekroczeni)\w+\s+(?:\w+\s+){0,4}$/i);
const MINIMUM = pl(
  /(?:min\.|minimum|minimaln\w*|co najmniej|mniejsz\w* niż|niższ\w* niż|mniej niż|poniżej|\bod)\s*[^\d]{0,40}$/i,
);
const MAKSIMUM = pl(
  /(?:maks?\.|max\s?\.?|maksimum|maksymaln\w*|co najwyżej|najwyżej|większ\w* niż|wyższ\w* niż|więcej niż|(?<!\w)przekr(?:acza|oczy)\w{0,2}(?!\w)|przewyższ\w+|\bdo)\s*[^\d]{0,40}$/i,
);

/**
 * Dzieli tekst między dwiema liczbami na słowa o poprzedniej i o następnej. „12 m dla domów, 5 m…” kończy się
 * przecinkiem, więc całość opisuje 12 m; „9 m, wysokość wiat – 5 m” od przecinka się zaczyna, więc opisuje 5 m.
 * Przecinek w liczbie („15,0 m”) i w wyliczeniu symboli („U33, U34, U43”) nie kończy zdania.
 */
const GRANICE = /;|,(?!\d)(?!\s*\d{0,3}[.\s]?[A-ZŁŚŻ]{1,5}[a-z]{0,2}[.\d\s,;)/-])/g;
function podziel(luka: string, pierwsza: boolean, ostatnia = false): [string, string] {
  if (pierwsza) return ['', luka];
  if (/^\s*[,;.]/.test(luka)) return ['', luka];
  if (ostatnia) return [luka.split(GRANICE)[0] ?? '', ''];
  if (/[,;]\s*$/.test(luka)) return [luka, ''];
  const i = [...luka.matchAll(GRANICE)].at(-1)?.index ?? -1;
  return i < 0 ? ['', luka] : [luka.slice(0, i), luka.slice(i)];
}

/**
 * Tabela po wyjęciu z PDF-a to ciąg liczb bez wierszy i kolumn. Zgadywanie, która jest czyja, zostawiamy człowiekowi
 * albo czatowi. Drugi znak to numery wierszy między wartościami: „intensywność 0,5 2 Maksymalna wysokość 9,5 3 …”.
 */
const tabela = (t: string): boolean =>
  (t.length > 700 && (t.match(/\d+(?:[.,]\d+)?/g)?.length ?? 0) > t.length / 28) ||
  (t.match(/\d\]?\s+\d{1,2}\.?\s?\p{Lu}\p{Ll}{3}/gu)?.length ?? 0) > 1;

const RZYMSKIE = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
/** „Nie więcej niż II kondygnacje nadziemne” to dwie kondygnacje. */
const arabskie = (t: string): string =>
  t.replace(/(?<![\p{L}\d.])([XVI]{1,4})(?=\s+(?:\p{L}+\s+)?kondygnac)/gu, (r) => {
    const n = RZYMSKIE.indexOf(r) + 1;
    return n ? String(n) : r;
  });

/** Budynek stanie w „strefie zabudowy”, więc zapis dla niej jest zapisem dla niego, a ten „poza strefą zabudowy” nie. */
const POZA_STREFA_ZABUDOWY = /poza stref\S* zabudowy/i;
const bezStrefyZabudowy = (t: string): string =>
  t.replace(/w stref\S* zabudowy(?! (?:śród|usług|mieszk))/gi, 'pod zabudowę');

const INNY_LIMIT = pl(/intensywnoś|biologicznie|powierzchni\w* zabudow|wysokoś|kondygnacj|miejsc|stanowisk/i);
/** „4) maksymalną wysokość: a) dla budynków mieszkalnych: – w terenach MW.1–MW.9: 16 m”: szukane słowo bywa dwa piętra wyżej. */
function nadTerminem(nad: string[], termin: RegExp): string {
  for (const [i, n] of nad.slice(0, 3).entries()) {
    if (n.length > 260) return '';
    if (termin.test(n))
      // „Intensywność: minimalna – 0,01, maksymalna:” ma swoją liczbę, ale ta druga stoi dopiero w podpunktach.
      return /\d\s*%|\d[.,]\d/.test(n) && !/maksymaln\S*\s*:\s*$/i.test(n)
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
  /** Z paragrafu o tym terenie, a nie z zasad wspólnych dla całego planu. */
  wlasny: boolean;
  /** Zapis mówi wprost o najmniejszej wartości: „od 0,1”, „nie niższa niż 8 m”. */
  minimum: boolean;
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
  // Bez paragrafu o tym terenie każda liczba byłaby cudza.
  if (symbol && !w.znaleziono) return { limity: [], wStrefie: [], zasady: [] };
  const moj = symbol ? naszTeren(symbol).dotyczy : () => false;
  const nazwany = (t: string) => (NAZWANY_TEREN.test(t) || ZACZYNA_SYMBOLEM.test(t)) && !WYJATEK.test(t);
  /** O czyim terenie jest punkt, mówi najbliższy zapis z symbolem: „§ 19. Obszar C: 6. Teren C4.1U1: a) wysokość…”. */
  const nasz = (p: Punkt, wspolny: boolean): boolean => {
    const poczatek = p.tekst.slice(0, 320);
    if (nazwany(poczatek) && !moj(poczatek)) return false;
    if (nazwany(poczatek.slice(0, 90))) return true;
    const wyzej = p.nad.find(nazwany);
    return wyzej === undefined ? wspolny || [poczatek, ...p.nad].some(moj) : moj(wyzej);
  };
  const lista = w.czesci.flatMap(({ tekst, oTerenie }) => {
    // W paragrafie z wieloma terenami (na przykład w tabeli) limit bez wskazanego terenu może być cudzy.
    const wspolny = !oTerenie || !symbol || moj(naglowek(tekst));
    return punkty(tekst)
      .filter((p) => {
        if (tabela(p.tekst) || /należy (?:przez to )?rozumieć/i.test(p.tekst)) return false;
        return !symbol || nasz(p, wspolny);
      })
      .map((p) => ({ ...p, tekst: arabskie(p.tekst), zrodlo: p.tekst, oTerenie, naglowek: naglowek(tekst) }));
  });

  /** Zapis bez wyjątku albo sam wyjątek, gdy mówi właśnie o tym terenie: „16 m, z wyjątkiem terenu MW.3: 12 m”. */
  const bezWyjatku = (t: string): string => {
    const m = WYJATEK_OD.exec(t);
    if (!m) return t;
    // Wyjątek trwa do średnika. Dalej jest już kolejny limit: „…, w tym poddasze; wysokość do kalenicy 10 m”.
    const koniec = t.indexOf(';', m.index);
    const dalej = koniec < 0 ? '' : t.slice(koniec);
    const [przed, po] = [t.slice(0, m.index), t.slice(m.index, koniec < 0 ? undefined : koniec)];
    if (/wyjątkiem|wyłączeniem|oprócz|nie dotyczy/i.test(m[0]) && NAZWANY_TEREN.test(po) && moj(po)) {
      // „25% z wyjątkiem terenów 2UP i 7UP, w których wynosi 15%, oraz terenu 8UP, w którym wynosi 35%”.
      const nasz = po
        .split(/,?\s+(?:oraz|a|i)\s+(?=(?:(?:dla|w|na)\s+)?teren)/i)
        .filter(moj)
        .join(' ');
      return /\d\s*(?:%|m)|\d[.,]\d/.test(nasz)
        ? `${przed.replace(/\d[\s\S]*$/, '')} ${nasz}`
        : dalej && bezWyjatku(dalej);
    }
    return /\d/.test(przed.replace(/^\S+[).]/, '')) ? `${przed}${dalej && bezWyjatku(dalej)}` : t;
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
      // Numer punktu to nie wartość: „1) rozbudowy” pod „zwiększenie intensywności zabudowy poprzez:”.
      const caly = bezWyjatku(
        bezStrefyZabudowy(p.tekst)
          .replace(/^\s*(?:\d{1,2}[a-z]?|[a-z]{1,2})\)\s*/, '')
          .replace(Z_PODDASZEM, ''),
      );
      const wlasny = termin.exec(caly);
      const rodzic = wlasny ? '' : nadTerminem(p.nad, termin);
      const zGory = !wlasny && !!rodzic;
      if ((!wlasny && !zGory) || p.nad.some((n) => n.length < 260 && !NAZWANY_TEREN.test(n) && DODATKI.test(n)))
        return [];
      const poczatek = wlasny?.index ?? 0;
      const t = skad === 'przed' ? caly.slice(0, poczatek) : skad === 'caly' ? caly : caly.slice(poczatek);
      if (NIE_USTALA.test(t.slice(0, 160))) return [];
      // „Wiat, dla których ustala się maksymalną wysokość 5 m”: o czym mowa, stoi przed szukanym słowem.
      if (
        skad === 'po' &&
        DODATKI.test(
          (
            caly
              .slice(0, poczatek)
              .split(/;\s|\.\s+(?=\p{Lu})/u)
              .at(-1) ?? ''
          ).slice(-200),
        )
      )
        return [];
      // „Zwiększenie maksymalnej powierzchni zabudowy”: odstępstwo stoi tuż przed szukanym słowem.
      if (wlasny && ODSTEPSTWO.test(caly.slice(0, poczatek))) return [];
      const wszystkie = liczby(t, jednostka);
      // Od najbliższego: „zabudowy usługowej” z punktu wyżej jest ważniejsze niż „usługowo-mieszkaniowej” z nagłówka.
      const nadrzedne = p.nad.filter((n) => n.length < 260 && /:\s*$/.test(n));
      const wStrefach = p.nad.some((n) => STREFA.test(n)) || STREFA.test(caly.slice(0, poczatek));
      return wszystkie.flatMap((q, i): Kandydat[] => {
        if (q.v < zakres[0] || q.v > zakres[1]) return [];
        // „Kondygnacji nie zagłębionych poniżej terenu do 5”: „poniżej” mówi tu o piwnicy, a nie o minimum.
        const przed = t
          .slice(wszystkie[i - 1]?.do ?? 0, q.od)
          .replace(/(?:poniżej|powyżej) (?:\S+ )?terenu/gi, 'terenu');
        if (POZA_STREFA_ZABUDOWY.test(przed)) return [];
        const kontekst = `${podziel(przed, i === 0)[1]}${podziel(t.slice(q.do, wszystkie[i + 1]?.od), false, !wszystkie[i + 1])[0]}`;
        if (symbol && NAZWANY_TEREN.test(kontekst) && !moj(kontekst)) return [];
        const metry = /^[\d.,\s]+(?:m²|m2|m kw|ha\b)/i.test(t.slice(q.od));
        // Przy dachu stromym gzyms jest niżej niż kalenica, a przy płaskim attyka to już szczyt budynku.
        const oCzesci = /płaski/i.test(kontekst) ? kontekst.replace(/(?:gzyms|okap|attyk)\S*/gi, '') : kontekst;
        if (DODATKI.test(oCzesci) || INNY_WYMIAR.test(przed) || (metry && WARUNEK.test(przed))) return [];
        // Pierwsza liczba zakresu „0,1–1,6” albo „0,4 < In < 1,2” to minimum.
        const minTu =
          MINIMUM.test(przed) || /^\s*(?:(?:[-–—÷]|do)\s*\d|(?:\([^)]{0,60}\)\s*)?[<≤])/.test(t.slice(q.do));
        const maksTu = MAKSIMUM.test(przed);
        const czolo = `${zGory ? rodzic : ''} ${caly.slice(0, poczatek)} ${i === 0 ? przed : ''}`;
        // „Nie może być niższa niż: a) w terenie 1UM – 25 m”: kierunek limitu stoi w punkcie nadrzędnym.
        const koniecRodzica = zGory ? `${rodzic.replace(/[:\s]+$/, '')} ` : '';
        const minCzolo = /minimaln|\bmin\./i.test(czolo) || MINIMUM.test(koniecRodzica);
        const maksCzolo = /maksymaln|\bmaks?\./i.test(czolo) || MAKSIMUM.test(koniecRodzica);
        if (rodzaj === 'gora' && (minTu || (!maksTu && minCzolo && !maksCzolo))) return [];
        if (rodzaj === 'dol' && !minTu && (MAKSIMUM.test(koniecRodzica) || (maksTu && !minCzolo))) return [];
        // O jakiej zabudowie mowa: najpierw słowa przy liczbie, potem punkt nadrzędny, na końcu początek tego samego punktu.
        const oCzym =
          [kontekst, ...nadrzedne, zGory ? rodzic : '', t.slice(0, q.od)]
            .map((x, nr) => (nr ? zNadrzednego(x, zabudowa) : trafnosc(x, zabudowa)))
            .find((x) => x !== 1) ?? 1;
        return [
          {
            ...q,
            kontekst: `${przed}${kontekst}`,
            // Najpierw rodzaj zabudowy, potem wymieniony teren, na końcu to, czy punkt od tego limitu się zaczyna.
            waga: oCzym && oCzym * 4 + (moj(kontekst) ? 2 : 0) + (zGory || poczatek < 45 ? 1 : 0),
            // „25 m, a w strefie obniżonej wysokości 16 m”: strefy dotyczy tylko druga liczba.
            strefa: wStrefach || STREFA.test(przed) || (i === wszystkie.length - 1 && STREFA.test(t.slice(q.do))),
            wlasny: !!p.oTerenie,
            minimum: minTu || (minCzolo && !maksTu && !MAKSIMUM.test(koniecRodzica)),
            cytat: jedenWiersz(`${wlasny ? '' : rodzic} ${p.zrodlo ?? p.tekst}`)
              .replace(/^\S{1,4}[).]\s*/, '')
              .slice(0, 260),
          },
        ];
      });
    });

  const limity: OdczytanyLimit[] = [];
  const wStrefie: OdczytanyLimit[] = [];
  const zasady = zasadyZPunktow(lista, zabudowa, (t) => !!symbol && NAZWANY_TEREN.test(t) && !moj(t));
  /** Najmniejsza wartość z zakresu: „od 3 do 4 kondygnacji”. Nie może być większa od limitu. */
  const najmniej = (pole: 'minIntensywnosc' | 'minWysokosc' | 'minKondygnacje', limit: PoleLimitu, k: Kandydat[]) => {
    const [x] = k
      // „Pergole na wysokości nie niższej niż 4,5 m” i prześwity bram to nie wysokość budynku.
      .filter(
        (q) => q.minimum && !q.strefa && q.waga > 0 && !/element|prześwit|przejści|przejazd|łączeni/i.test(q.cytat),
      )
      .sort((a, b) => b.waga - a.waga || a.v - b.v);
    const gora = limity.find((l) => l.pole === limit)?.wartosc;
    if (x && gora !== undefined && x.v <= gora) zasady.push({ pole, wartosc: x.v, cytat: x.cytat });
  };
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
    // Ogólny zakaz budynków powyżej 20 m nie zastąpi „do 9 m” z paragrafu o tym terenie, nawet gdy pada w nim słowo
    // „strefa”: wtedy to strefa planu, czyli po prostu ten teren.
    const wszedzieK = k.filter((x) => !x.strefa);
    const wlasneStrefy = wszedzieK.some((x) => x.wlasny) ? [] : k.filter((x) => x.strefa && x.wlasny && x.waga);
    const wszedzie = wybierz(wszedzieK.length && wlasneStrefy.length ? wlasneStrefy : wszedzieK);
    const strefowy = wybierz(k.filter((x) => x.strefa));
    if (wszedzie) limity.push(wszedzie);
    if (strefowy && strefowy.wartosc !== wszedzie?.wartosc) wStrefie.push(strefowy);
    return !!wszedzie;
  };

  const BEZ_JEDNOSTKI = '(?![\\d%]|[.,]\\d|\\s*(?:%|m\\b|m²|m2|kondyg|miejsc|proc|°|stop))';
  const INTENSYWNOSC = pl(/intensywnoś\w*(?: \w+){0,2}? zabudowy|wskaźnik\w* intensywnoś\w*/i);
  const intensywnosci = znajdz(INTENSYWNOSC, BEZ_JEDNOSTKI, [0.02, 15], 'gora');
  // Silnik liczy intensywność nadziemną, więc gdy plan podaje obie, ta jest właściwa.
  const nadziemne = intensywnosci.filter((k) => /nadziemn/i.test(k.cytat));
  dodaj('intensywnosc', nadziemne.length ? nadziemne : intensywnosci, 'mniejszy');
  najmniej('minIntensywnosc', 'intensywnosc', znajdz(INTENSYWNOSC, BEZ_JEDNOSTKI, [0.01, 10], 'dol'));

  /** Udział zapisany w procentach albo ułamkiem: „30%”, „0,30”. */
  const udzialy = (termin: RegExp, rodzaj: 'gora' | 'dol', skad: 'po' | 'przed'): Kandydat[] => {
    // „Minimum 0%” też jest ustaleniem planu: znosi zieleń wymaganą przez warunki techniczne.
    const wProc = znajdz(termin, '(?:%|proc)', [rodzaj === 'dol' ? 0 : 0.5, 100], rodzaj, skad);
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
  const METRY = 'm(?![²2\\p{L}\\d])';
  const wysokosci = znajdz(WYSOKOSC, METRY, [3, 200], 'gora');
  // Narzędzie rysuje dach płaski, a ten ma często własny, niższy limit. „Wysokość zabudowy 21 m, w tym budynków 16 m”:
  // pierwsza liczba obejmuje kominy i maszty, więc dla budynku wiąże druga.
  const wezsze = [/płaski/i, /wysokoś\S* budynk/i]
    .map((r) => wysokosci.filter((k) => r.test(k.kontekst)))
    .find((k) => k.some((x) => x.waga >= Math.max(...wysokosci.map((y) => y.waga)) - 1));
  dodaj('wysokosc', wezsze ?? wysokosci, 'mniejszy');
  najmniej('minWysokosc', 'wysokosc', znajdz(WYSOKOSC, METRY, [2.5, 100], 'dol'));
  // „Przy dachu płaskim 8 m, przy dwuspadowym 10 m”: druga liczba przyda się, gdy plan dopuszcza oba dachy.
  const plaska = limity.find((l) => l.pole === 'wysokosc')?.wartosc;
  const stroma = wysokosci
    .filter((k) => !k.strefa && k.waga > 0 && /strom|spadow|kaleni/i.test(k.kontekst))
    .sort((a, b) => b.waga - a.waga || a.v - b.v)[0];
  if (wezsze && plaska !== undefined && stroma && stroma.v > plaska)
    zasady.push({ pole: 'kalenica', wartosc: stroma.v, cytat: stroma.cytat });
  const KONDYGNACJE = pl(/wysokoś\w*|kondygnacj\w*/i);
  const kondygnacje = [
    ...znajdz(KONDYGNACJE, 'kondygn\\p{L}*(?! podziemn)', [2, 60], 'gora', 'caly'),
    ...znajdz(
      pl(/(?:liczb\w+|ilość) kondygnacj\w*(?: nadziemn\w+)?/i),
      '(?![\\d%]|[.,]\\d|\\s*(?:%|m\\b|m²|m2|miejsc|kondyg))',
      [1, 60],
      'gora',
    ),
  ];
  const przyPlaskim = kondygnacje.filter((k) => /płaski/i.test(k.kontekst));
  dodaj('kondygnacje', przyPlaskim.length ? przyPlaskim : kondygnacje, 'mniejszy');
  najmniej(
    'minKondygnacje',
    'kondygnacje',
    znajdz(KONDYGNACJE, 'kondygn\\p{L}*(?! podziemn)', [2, 20], 'dol', 'caly').concat(
      znajdz(
        pl(/(?:liczb\w+|ilość|o liczbie) kondygnacj\w*(?: nadziemn\w+)?/i),
        '(?![\\d%]|[.,]\\d|\\s*(?:%|m\\b|m²|m2|miejsc))',
        [2, 20],
        'dol',
      ),
    ),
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
  const zakaz = zakazBudowy(lista);
  const parking = miejsca(
    lista.map((p) => ({ ...p, tekst: bezWyjatku(p.tekst) })),
    zabudowa,
  );
  if (parking) limity.push(parking);
  // Sześć kondygnacji w 3,5 m: jedna z tych liczb dotyczy czegoś innego, a nie wiadomo która, więc odpadają obie.
  const ile = (pole: PoleLimitu) => limity.find((l) => l.pole === pole)?.wartosc;
  const [wys, kond] = [ile('wysokosc'), ile('kondygnacje')];
  const sprzeczne = wys !== undefined && kond !== undefined && wys / kond < 2.3;
  return {
    limity: sprzeczne ? limity.filter((l) => l.pole !== 'wysokosc' && l.pole !== 'kondygnacje') : limity,
    wStrefie,
    zasady,
    ...(zakaz ? { zakaz } : {}),
  };
}

/** Miejsce, w którym obowiązuje zakaz częściowy: pas przy drodze, strefa z rysunku, tył działki. */
const CZESCIOWY = pl(
  /stref\w*|(?<!\w)pas(?:ie|ach|em|y)?(?!\w)|odległoś|od strony|w granic\w+ (?:dział|z )|poza |pomiędzy|(?<!\w)między|przed |wzdłuż|części|odcink|lini\w* (?:zabudowy|energ|elektro|wysok)|sąsiedztw|podziemn|zasięg|oznaczon\w+ na rysunku|do czasu|kontenerow|tymczasow/i,
);
/** Zakaz stawiania budynków w zapisach terenu. Zakaz w samej strefie albo pasie nim nie jest. */
function zakazBudowy(lista: Punkt[]): string | undefined {
  for (const p of lista) {
    // „Część terenów 8MN i 9MN leży na obszarze zagrożonym powodzią”: zakaz dotyczy tylko tej części.
    if (!p.oTerenie || /częś\S+ (?:\S+ )?teren|narażon/i.test(p.naglowek ?? '')) continue;
    const rodzic = p.nad[0] && /zakaz\S*(?: się)?:?\s*$|nie dopuszcza się:?\s*$/i.test(p.nad[0]) ? `${p.nad[0]} ` : '';
    const m = ZAKAZ_BUDOWY.exec(`${rodzic}${p.tekst}`);
    if (!m) continue;
    const przed =
      `${rodzic}${p.tekst}`
        .slice(0, m.index)
        .split(/[;.]\s/)
        .at(-1) ?? '';
    if ([przed, m[0], ...p.nad.filter((n) => n.length < 260)].some((x) => CZESCIOWY.test(x))) continue;
    return jedenWiersz(`${rodzic}${p.tekst}`)
      .replace(/^\S{1,4}[).]\s*/, '')
      .slice(0, 260);
  }
  return undefined;
}

const RODZAJE_INNE = {
  mieszkanie: pl(/inn\w*\s+(?:funkcj\w*\s+|przeznaczeni\w*\s+)?niż\s+mieszk/i),
  praca: pl(/(?:budynk\w*|obiek\w*)[^,;]{0,50}\sinn\w*\s+(?:funkcj\w*\s+)?niż\s+usług/i),
};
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
    // „1) liczbę miejsc do parkowania: a) mieszkaniowe – minimum 1,5 na każde mieszkanie”: miejsca są piętro wyżej.
    .map((p) =>
      !/miejsc|stanowisk/i.test(p.tekst) &&
      /na każd\S* mieszkani/i.test(p.tekst) &&
      /miejsc|stanowisk/i.test(p.nad[0] ?? '')
        ? p.tekst.replace(/(\d(?:[.,]\d+)?)\s+(?=na każd)/i, '$1 miejsca ')
        : p.tekst,
    )
    // „- dla sklepów 1 stanowisko na 20 m², - dla biur 3 na 100 m²”: każda funkcja osobno.
    .flatMap((t) => t.split(/[,;:]\s+[-–•]\s+(?=(?:dla|na|w)\s)/))
    .filter((t) => /miejsc|stanowisk|m\. ?p\./i.test(t) && !/rower/i.test(t) && trafnosc(t, z))
    // „Lokal usługowy w budynku o przeznaczeniu innym niż usługowym” to sklep w bloku, a nie biurowiec.
    .filter((t) => !(RODZAJE_INNE[TYPY_DOMOW[z] || z === 'wielorodzinna' ? 'mieszkanie' : 'praca'] as RegExp).test(t));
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
  // Sklep, hotel i szkoła mają własne wskaźniki, które biura nie dotyczą. „Handel i usługi” to już zapis ogólny.
  const SZCZEGOLNE =
    /(?:usług\S*\s+)?(?:handl|sprzedaż|gastronom|hotel|restaurac|oświat|szk[oó]ł|zdrow|sport|kult)\S*/gi;
  const cudzy = (x: string) =>
    z === 'biurowa' &&
    !/usług\S* inn\S* niż/i.test(x) &&
    (/powierzchni\S* (?:sprzedaż|handl)/i.test(x) ||
      (x.search(SZCZEGOLNE) >= 0 && !USLUGI.test(x.replace(SZCZEGOLNE, ''))));
  for (const t of [
    ...oMiejscach.filter((x) => wlasny.test(x)),
    ...oMiejscach.filter((x) => trafnosc(x, z) === 3 && !cudzy(x)),
  ]) {
    // Z zakresu „od 10 do 23 miejsc” wymagana jest dolna granica.
    const m = new RegExp(
      `${LICZBA}(?:\\s*(?:do|[-–])\\s*\\d{1,3})?\\s*${MIEJSCE}(?:(?!miejsc|stanowisk)[^.;]){0,80}?(?:na|/)\\s*(?:każde\\s+)?(\\d{1,2} ?\\d{0,3})\\s*(?:m²|m2)`,
      'iu',
    ).exec(t);
    const na100 = m
      ? (Number((m[1] as string).replace(',', '.')) * 100) / Number((m[2] as string).replace(' ', ''))
      : 99;
    if (na100 <= 10) return wynik(na100, t);
  }
  return undefined;
}
