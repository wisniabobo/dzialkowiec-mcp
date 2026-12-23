import './dopelnienia.js';
import { extractText, getDocumentProxy } from 'unpdf';
import { adresyDziennika, czyProjekt } from './dzienniki.js';
import { BladZrodla, sprobuj } from './http.js';
import { odkoduj } from './ogc.js';
import { doPamieci, zPamieci } from './pamiec.js';
import { pobierzPubliczny } from './publiczny.js';

export interface Uchwala {
  url: string;
  tekst: string;
  strony?: number;
  /** Pliki, do których prowadzi strona, gdy sama nie zawiera treści uchwały. */
  pliki: { opis: string; url: string }[];
  /** Plik to same obrazy stron: tekst trzeba odczytać wzrokiem (`stronySkanu`). */
  skan?: boolean;
  /** Projekt, a nie uchwała: nie obowiązuje. */
  projekt?: boolean;
}

export interface ZnalezioneZapisy {
  u: Uchwala;
  w: WyciagUchwaly;
  zmiany: Uchwala['pliki'];
  skan?: Uchwala;
  /** Obiecujące dokumenty, których nie udało się pobrać. Jednym z nich może być obowiązująca uchwała. */
  pominiete: { url: string; powod: string }[];
}

const MAKS_POBRAN = 8;

/**
 * Link z rejestru zwykle prowadzi na stronę urzędu, a uchwała leży dwie podstrony dalej. Idziemy za najbardziej
 * obiecującymi odnośnikami, aż trafi się zapis o wskazanym terenie. Gdy strona podaje rok i pozycję w dzienniku
 * urzędowym, sięgamy też tam: tekst jest pewny, ale plik z rysunkami bywa ogromny, więc nie na początku.
 * Projekt uchwały zostaje tylko wtedy, gdy nie ma nic innego, i jest tak oznaczony.
 */
export async function znajdzZapisy(
  url: string,
  symbol?: string,
  pobierz: (url: string) => Promise<Uchwala> = wczytajUchwale,
): Promise<ZnalezioneZapisy> {
  const start = await pobierz(url);
  let skan = start.skan ? start : undefined;
  let naj = { u: start, w: wyciagZUchwaly(start.tekst, symbol) };
  const gotowe = () => naj.w.znaleziono && !naj.u.projekt;
  const kolejka = [
    ...adresyDziennika(start.tekst)
      .slice(0, 2)
      .map((x) => ({ opis: 'Dziennik urzędowy', url: x, ocena: 4, glebokosc: 9 })),
    ...start.pliki.map((p) => ({ ...p, ocena: ocenaOdnosnika(p), glebokosc: 1 })),
  ];
  const byly = new Set([url, start.url]);
  const pominiete: ZnalezioneZapisy['pominiete'] = [];
  for (let i = 0; i < MAKS_POBRAN && !gotowe(); i++) {
    kolejka.sort((a, b) => b.ocena - a.ocena);
    const k = kolejka.shift();
    if (!k) break;
    if (byly.has(k.url)) continue;
    byly.add(k.url);
    const r = await sprobuj(pobierz(k.url));
    if (!r.ok) {
      if (k.ocena >= 5) pominiete.push({ url: k.url, powod: r.blad });
      continue;
    }
    if (r.dane.skan) skan ??= r.dane;
    const w = wyciagZUchwaly(r.dane.tekst, symbol);
    const lepszy = naj.w.znaleziono
      ? w.znaleziono && !!naj.u.projekt && !r.dane.projekt
      : w.znaleziono || w.tresc.length > naj.w.tresc.length;
    if (lepszy) naj = { u: { ...r.dane, pliki: start.pliki }, w };
    // Podstrona z załącznikiem jest tak samo obiecująca, jak odnośnik, który do niej prowadził.
    if (k.glebokosc < 3)
      kolejka.push(
        ...r.dane.pliki.map((p) => ({ ...p, ocena: k.ocena + ocenaOdnosnika(p), glebokosc: k.glebokosc + 1 })),
      );
  }
  const zmiany = kolejka.filter((k) => /zmian/i.test(k.opis) && k.ocena >= 5 && !byly.has(k.url));
  return { ...naj, zmiany: zmiany.map(({ opis, url: adres }) => ({ opis, url: adres })), skan, pominiete };
}

const MIESIAC = 30 * 24 * 3_600_000;

/** Tekst uchwały z pliku albo strony. Pliki PDF zostają w pamięci na dysku, strony czytamy za każdym razem. */
export async function wczytajUchwale(url: string): Promise<Uchwala> {
  const klucz = `uchwala-1:${url}`;
  const byla = await zPamieci<Uchwala>(klucz, MIESIAC);
  if (byla) return byla;
  const u = await pobierzUchwale(url);
  if (u.strony) await doPamieci(klucz, u);
  return u;
}

async function pobierzUchwale(url: string): Promise<Uchwala> {
  const { dane, typ, url: koncowy } = await pobierzPubliczny(url);
  if (dane.toString('latin1', 0, 5) === '%PDF-') {
    const pdf = await getDocumentProxy(new Uint8Array(dane));
    const { text, totalPages } = await extractText(pdf, { mergePages: false });
    const tekst = text.join('\n');
    // Skan albo czcionka bez tabeli znaków: litery widać na stronie, ale w tekście są krzaki.
    const krzaki = tekst.length > 2000 && !/zabudow|teren|uchwa|przeznacz/i.test(tekst);
    if (krzaki || tekst.replace(/\s/g, '').length < 60 * Math.min(totalPages, 5))
      return { url: koncowy, tekst: '', strony: totalPages, pliki: [], skan: true };
    return { url: koncowy, tekst: wyczysc(tekst), strony: totalPages, pliki: [], projekt: czyProjekt(tekst) };
  }
  if (/html|xml|text/i.test(typ)) {
    const kodowanie =
      /charset=["']?([\w-]+)/i.exec(typ)?.[1] ?? /charset=["']?([\w-]+)/i.exec(dane.toString('latin1', 0, 3000))?.[1];
    const html = new TextDecoder(
      /^(iso-8859-2|windows-1250|utf-8)$/i.test(kodowanie ?? '') ? kodowanie : 'utf-8',
    ).decode(dane);
    const pliki = [...html.matchAll(/<a\b[^>]*href\s*=\s*["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
      .map((m) => ({ opis: bezPowtorzen(bezZnacznikow(m[2] as string)).slice(0, 120), url: odkoduj(m[1] as string) }))
      .flatMap((p) => {
        try {
          const cel = new URL(p.url, koncowy);
          return /^https?:$/.test(cel.protocol) && cel.href !== koncowy ? [{ ...p, url: cel.href }] : [];
        } catch {
          return [];
        }
      })
      .filter((p, i, w) => ocenaOdnosnika(p) > 0 && w.findIndex((q) => q.url === p.url) === i)
      .sort((p, q) => ocenaOdnosnika(q) - ocenaOdnosnika(p))
      .slice(0, 12);
    return {
      url: koncowy,
      tekst: wyczysc(bezZnacznikow(html.replace(/<(script|style|nav|header|footer)[\s\S]*?<\/\1>/gi, ' '), '\n')),
      pliki,
    };
  }
  throw new BladZrodla('Uchwała', `nieobsługiwany format pliku (${typ || 'nieznany'})`, 415);
}

/** „zobacz zobacz załącznik” → „zobacz załącznik”: ikona i podpis odnośnika często mają ten sam tekst. */
const bezPowtorzen = (s: string) => s.replace(/(^|\s)(\S+)(\s+\2)+(?=\s|$)/gi, '$1$2');

/** Na ile odnośnik wygląda na treść uchwały: strony urzędów mieszają ją z rysunkami, prognozami i menu. */
export function ocenaOdnosnika({ opis, url }: { opis: string; url: string }): number {
  const o = `${opis} ${url}`;
  if (/rysun|mapa|graficzn|rozstrzygni|prognoz|ekofizjo|krajobraz|uzasadnien|wniosk|polityk|cookie|facebook/i.test(o))
    return 0;
  let n = 0;
  if (/projekt|zarządzeni|druk nr|autopoprawk|wyłożeni/i.test(opis)) n -= 6;
  if (/tekst|treść|ujednolicon/i.test(opis)) n += 3;
  if (/uchwał/i.test(opis)) n += 2;
  if (/\.(pdf|docx?|rtf)(\?|$)|plik|getfile|download|show_pdf|akt\.pdf|\/akty?\//i.test(url)) n += 2;
  if (/pobierz|zobacz załącznik|otwórz/i.test(opis)) n += 1;
  if (/załącznik nr/i.test(opis)) n -= 2;
  return n;
}

const bezZnacznikow = (s: string, blok = ' ') =>
  odkoduj(s.replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)[^>]*>/gi, blok).replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .trim();

/** Stare pliki PDF zapisują polskie litery w cp1250 albo ISO 8859-2, a czytnik widzi je jako cp1252. */
const KRZAKI: Record<string, string> = Object.fromEntries(
  [
    '¹ą',
    'æć',
    'êę',
    '³ł',
    'ñń',
    'œś',
    'Ÿź',
    '¿ż',
    '¥Ą',
    'ÆĆ',
    'ÊĘ',
    '£Ł',
    'ÑŃ',
    'ŒŚ',
    '¯Ż',
    '±ą',
    '¶ś',
    '¼ź',
    '¡Ą',
    '¦Ś',
  ].map(([z = '', na = '']) => [z, na]),
);
export function naprawLitery(t: string): string {
  const zle = t.match(/[¹æê³ñœŸ¿±¶¼]/g)?.length ?? 0;
  const dobre = t.match(/[ąćęłńśźż]/g)?.length ?? 0;
  if (zle < 20 || zle < dobre * 3) return t;
  return t.replace(/(?<=\p{L})[¹æê³ñœŸ¿±¶¼]|[¹æê³ñœŸ¿¥ÆÊ£ÑŒ¯±¶¼¡¦](?=\p{L})/gu, (z) => KRZAKI[z] ?? z);
}

function wyczysc(t: string): string {
  return (
    naprawLitery(t)
      .replace(/[\u00a0\u2009\u202f\u2007]/g, ' ')
      .replace(/\u00ad/g, '')
      // Stare PDF-y zapisują „ż” jako „Ŝ”; po polsku tej litery nie ma, więc zamiana jest pewna.
      .replaceAll('Ŝ', 'ż')
      // Nagłówki stron dzienników urzędowych i generatora aktów.
      .replace(/Id: [A-Z0-9-]{20,}\. ?Podpisany[\s—–-]*(Strona \d+)?/g, '')
      .replace(/Strona \d+[—–]{3,}|[—–]{3,}Strona \d+/g, '')
      .replace(/^.*(Dziennik Urzędowy Województwa|Id: [0-9A-F-]{20,}|Podpisany Strona \d+).*$/gm, '')
      .replace(/(\p{Ll})-\n(\p{Ll})/gu, '$1$2')
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim()
  );
}

/** Symbol terenu bywa pisany „1MW”, „1 MW”, „1.MW” albo „MW.1”. Dopasowanie nie łapie „11MW” ani „1MWU”. */
export function wzorSymbolu(symbol: string): RegExp {
  const czesci = symbol.trim().match(/\d+|[A-ZŁŚŻ]+[a-ząćęłńóśźż]*|[^\sA-Za-z\d.]/g) ?? [symbol];
  const srodek = czesci.map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('[\\s.\\-]*');
  return new RegExp(`(?<![\\p{L}\\d])${srodek}(?![\\p{L}\\d])(?!\\.\\d)`, 'u');
}

/** Czy tekst mówi o zakresie, do którego należy symbol: „MW.1–MW.21” obejmuje MW.5, a „od 1MN do 6MN” 4MN. */
export function wZakresie(t: string, symbol: string): boolean {
  const s = symbol.replace(/\s/g, '');
  // Symbol złamany na końcu wiersza: „82.05- MW4”.
  const wiersz = t.replace(/\s+/g, ' ').replace(/(\d-) (?=\p{Lu})/gu, '$1');
  const doo = ' ?(?:[-–—]|do) ?';
  const wsrod = (nr: string, rodzaj: string, zakres: (r: string) => string): boolean =>
    /\p{Lu}/u.test(rodzaj) &&
    [...wiersz.matchAll(new RegExp(zakres(rodzaj.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')), 'gu'))].some(
      (z) => Number(z[1]) <= Number(nr) && Number(nr) <= Number(z[2]),
    );
  // „5U1” może być piątym terenem U1 albo pierwszym terenem 5U, więc sprawdzamy oba odczyty.
  const koncowy = s.match(/^(.*\D)(\d+)$/);
  const poczatkowy = s.match(/^(\d+)\.?(\D.*)$/);
  return (
    // Drugi koniec bez przedrostka tylko bez odstępów: „MW.1-21” to zakres, a „MW1 – 4 kondygnacje” już nie.
    (!!koncowy &&
      wsrod(
        koncowy[2] as string,
        (koncowy[1] as string).replace(/\.$/, ''),
        (r) => `(?<![\\p{L}])${r}[. ]*(\\d+)(?:${doo}${r}[. ]*|[-–—])(\\d+)(?![\\d.,]*\\s*(?:%|m\\b|kondyg))`,
      )) ||
    (!!poczatkowy &&
      wsrod(
        poczatkowy[1] as string,
        poczatkowy[2] as string,
        (r) => `(?<!\\d)(\\d+)[. ]*(?:${r})?${doo}(\\d+)[. ]*${r}(?![\\p{L}\\d])`,
      ))
  );
}

/** „Do czterech kondygnacji” → „do 4 kondygnacji”. Jedynki nie ruszamy: „na jednej kondygnacji” to nie limit. */
const SLOWNIE =
  'dwóch|dwie|dwu|trzech|trzy|czterech|cztery|pięciu|pięć|sześciu|sześć|siedmiu|siedem|ośmiu|osiem|dziewięciu|dziewięć|dziesięciu|dziesięć';
const CYFRY: Record<string, number> = Object.fromEntries(
  [
    ['dwóch', 'dwie', 'dwu'],
    ['trzech', 'trzy'],
    ['czterech', 'cztery'],
    ['pięciu', 'pięć'],
    ['sześciu', 'sześć'],
    ['siedmiu', 'siedem'],
    ['ośmiu', 'osiem'],
    ['dziewięciu', 'dziewięć'],
    ['dziesięciu', 'dziesięć'],
  ].flatMap((s, i) => s.map((x) => [x, i + 2])),
);
export const cyframi = (t: string): string =>
  t.replace(new RegExp(`(?<!\\p{L})(${SLOWNIE})(?=\\s+(?:(?:pełn|now|nadziemn)\\p{L}+\\s+)?kondygnacj)`, 'giu'), (x) =>
    String(CYFRY[x.toLowerCase()] ?? x),
  );

/** `\w` w JavaScripcie nie zna polskich liter: gubi „ó” w „terenów” i „ć” w „wysokość”. Tu już je zna. */
export const pl = (r: RegExp): RegExp => new RegExp(r.source.replaceAll('\\w', '[\\p{L}\\d]'), `${r.flags}u`);

/** Zapis z liczbą, który da się wpisać do obliczeń. „Niska intensywność” w nazwie terenu nim nie jest. */
const LIMIT = pl(
  /(wskaźnik\w* intensywności|intensywnoś\w+ zabudowy)[^§]{0,120}?\d|(wysokoś\w+|biologicznie czynn|powierzchni\w* zabudowy|kondygnacj)[^§]{0,200}?\d+([.,]\d+)?\s*(%|m\b|m²|m2|kondygn)/i,
);
const WYSOKOSC = /wysokoś[^§]{0,200}?\d+([.,]\d+)?\s*m\b/i;
const INTENSYWNOSC = pl(/intensywnoś\w* zabudowy[^§]{0,160}?\d|powierzchni\w* zabudowy[^§]{0,200}?\d+\s*%/i);
const WAZNE =
  /intensywnoś|wysokoś[ćc]i? (zabudowy|budynk)|biologicznie czynn|powierzchni(a|ę|i)? zabudowy|miejsc (parkingow|postojow|do parkowania)|stanowisk|lini[eaię] zabudowy|kondygnacj|geometri|kąt nachylenia|przeznaczeni/i;
/** Wskaźnik miejsc postojowych: „1,2 miejsca na 1 mieszkanie”, „30 miejsc na 1000 m²”, „1 m.p. na 1 mieszkanie”. */
const WSKAZNIK_MIEJSC =
  /\d[^§;]{0,60}?(miejsc|stanowisk|m\. ?p\.)[^§;]{0,60}?\bna\s+(każd|jed|1 |\d+)|(miejsc|stanowisk)[^§;]{0,80}?\d[^§;]{0,30}?\bna\s+(każd|jed|1 |\d+)/i;
/** Funkcje, o które chodzi przy koncepcji; żłobki i cmentarze pomijamy. */
const FUNKCJA = /mieszkan|jednorodzinn|wielorodzinn|biur|handl|sprzedaż|usług|magazyn|produkc/i;

/** Punkty wyliczenia: „1)”, „a)”, a wyżej ustęp „1.” i paragraf. Im niższy numer, tym wyższy poziom. */
export const poziom = (l: string): number => {
  // Uchwały zmieniające cytują nowe brzmienie, więc ustęp zaczyna się od „3. zamiast od 3.
  const w = l.replace(/^\s*[„"”]?\s*/, '');
  if (/^§/.test(w)) return 0;
  if (/^\d+[a-z]?\.\s/.test(w)) return 1;
  if (/^(\d+[a-z]?\)|\d{1,2}(\.\d{1,2}){1,3}\.?\s+\p{Lu})/u.test(w)) return 2;
  return /^[a-ząćęłńóśźż]{1,2}\)/.test(w) ? 3 : 9;
};

/** Symbol w tekście: „MW.1”, „12MN/U”, „105.03-MW1”, „1Kz-MN”. Zwykłe słowo pisane wielką literą nim nie jest. */
const SYMBOL_W_TEKSCIE = '(?:\\d[\\d.]{0,7}[-_.\\s]?)?[A-ZŁŚŻ]{1,5}[a-z]{0,2}(?![\\p{L}\\d]*[a-ząćęłńóśźż])';
export const NAZWANY_TEREN = new RegExp(
  `(?:(?:[Tt]eren|[Oo]bszar)\\p{L}*:?\\s+(?:o?znaczon\\p{L}+\\s+)?(?:na rysunku planu\\s+)?(?:symbol\\p{L}*:?\\s+)?|symbol\\p{L}*:?\\s+)(?:od\\s+)?${SYMBOL_W_TEKSCIE}`,
  'u',
);
/** Punkt, który zaczyna się od symbolu: „b) 34MW,U i 35MW,U – do czterech kondygnacji”. */
export const ZACZYNA_SYMBOLEM =
  /^\s*(?:\d+[a-z]?[).]|[a-z]{1,2}\)|[-–•])\s*(?:dla )?(?:\d[\d.]{0,7}[-_.\s]?[A-ZŁŚŻ]{1,5}|[A-ZŁŚŻ]{1,5}[.\s]?\d)[a-z]{0,2}(?![\p{L}\d]*[a-ząćęłńóśźż])/u;
/** „16 m, z wyjątkiem terenu MW.3”: nazwany jest inny teren, ale zasada dotyczy właśnie pozostałych. */
export const WYJATEK = pl(
  /(wyjątkiem|wyłączeniem|oprócz|poza|nie dotycz\w+|inn\w+ niż)\s+(\w+\s+){0,3}([Tt]eren|[Oo]bszar|\d{0,3}[A-ZŁŚŻ]{1,5}[.\d])|pozostał\w+ ([Tt]eren|[Oo]bszar)/,
);

/**
 * Usuwa z paragrafu ustępy i punkty, które wprost mówią o innych terenach: „a) w terenach MW.1, MW.2: 16 m”.
 * Zostaje wszystko, co dotyczy wskazanego terenu albo wszystkich.
 */
function tylkoTenTeren(p: string, dotyczy: (t: string) => boolean): string {
  const linie = p.split('\n').filter((l) => !/^[\s–—_-]*$/.test(l));
  let pomijany = 9;
  return linie
    .filter((l, i) => {
      const n = poziom(l);
      if (n > 0 && n < 9 && n <= pomijany) {
        // Punkt ciągnie się do następnego numeru; lista symboli bywa złamana na kilka wierszy.
        let k = i + 1;
        while (k < linie.length && k < i + 6 && poziom(linie[k] as string) === 9) k++;
        const punkt = linie.slice(i, k).join(' ').slice(0, 320);
        const nazwany = NAZWANY_TEREN.test(punkt) || ZACZYNA_SYMBOLEM.test(punkt);
        pomijany = nazwany && !WYJATEK.test(punkt) && !dotyczy(punkt) ? n : 9;
      } else if (n === 0) pomijany = 9;
      return pomijany === 9;
    })
    .join('\n');
}

export interface WyciagUchwaly {
  tresc: string;
  /** Czy znaleziono paragraf o tym konkretnym terenie. */
  znaleziono: boolean;
  symbole: string[];
  /** Ta sama treść w częściach: paragrafy o tym terenie i zasady wspólne dla całego planu. */
  czesci: { tekst: string; oTerenie: boolean }[];
}

/**
 * Za uchwałą bywa załącznik z uwagami mieszkańców do projektu: są tam symbole terenów, liczby i imiona, a żadnych
 * przepisów. Odcinamy go w całości.
 */
function bezUwag(tekst: string): string {
  const koniec = tekst.lastIndexOf('wchodzi w życie');
  if (koniec < 0) return tekst;
  const uwagi = /rozpatrz\p{L}+\s+(?:\p{L}+\s+){0,2}uwag/iu.exec(tekst.slice(koniec));
  return uwagi ? tekst.slice(0, koniec + uwagi.index) : tekst;
}

/** Zdanie otwierające ustęp: do pierwszego punktu wyliczenia albo następnego ustępu. */
export function naglowek(u: string): string {
  const [pierwszy = '', drugi = ''] = u.split(/\n(?=\s*(?:\d+[a-z]?[.)]|[a-ząćęłńóśźż]{1,2}\)|[-–•])\s)/);
  return (pierwszy.length < 40 ? `${pierwszy} ${drugi}` : pierwszy).slice(0, 1500);
}

/** Z całej uchwały wybiera to, co potrzebne do obliczeń: ustalenia dla terenu i zasady parkowania. */
export function wyciagZUchwaly(tekst: string, symbol: string | undefined, maks = 6000): WyciagUchwaly {
  // Strona urzędu bez ani jednego paragrafu to tylko menu i odnośniki.
  if (!/§ ?\d/.test(tekst)) return { tresc: okolice(tekst, symbol), znaleziono: false, symbole: [], czesci: [] };
  const paragrafy = bezUwag(tekst)
    .split(/\n(?=\s*§ ?\d+[a-z]?\.?)/)
    .map((p) => p.trim());
  const symbole = [
    ...new Set(
      tekst.match(
        /(?<![\p{L}\d.])\d{0,3}\.?(?:MW|MN|MU|MNU|MWU|UM|U|UP|ZP|MM)[a-z]?(?:[/-][A-Z]{1,3}[a-z]?)?(?:\.?\d{1,3})?(?![\p{L}\d])/gu,
      ) ?? [],
    ),
  ]
    .filter((s) => s.length > 1)
    .slice(0, 40);
  const czesci: WyciagUchwaly['czesci'] = [];
  let dlugosc = 0;
  let limitCalosci = maks;
  const dodaj = (s: string, oTerenie = false) => {
    if (!s || dlugosc + s.length > limitCalosci || czesci.some((c) => c.tekst === s)) return;
    czesci.push({ tekst: s, oTerenie });
    dlugosc += s.length;
  };
  let znaleziono = false;
  if (symbol) {
    const w = wzorSymbolu(symbol);
    const dotyczy = (p: string) => w.test(p) || wZakresie(p, symbol);
    const trafione = paragrafy.filter(dotyczy).map((p) => tylkoTenTeren(p, dotyczy));
    const maLimit = (p: string) => LIMIT.test(cyframi(p));
    // Paragraf jest o tym terenie, gdy wymienia go w nagłówku swoim albo ustępu. Sama wzmianka w środku
    // („garaż wspólny z terenem 1MW”) nie wystarcza, bo limity obok dotyczą wtedy czegoś innego.
    const oTerenie = trafione.filter(
      (p) => maLimit(p) && p.split(/\n(?=\s*\d+[a-z]?\.\s)/).some((u) => dotyczy(naglowek(u))),
    );
    const wWierszu = trafione.filter(
      (p) =>
        !oTerenie.includes(p) &&
        maLimit(p) &&
        p.split('\n').some((l) => dotyczy(l) && /[:–-]\s*\d+([.,]\d+)?/.test(l.replace(w, ''))),
    );
    const glowne = [...oTerenie, ...wWierszu];
    znaleziono = glowne.length > 0;
    for (const p of (glowne.length ? glowne : trafione).slice(0, 4))
      dodaj(skrocParagraf(p, glowne.length ? 4200 : 900), true);
    // Starsze plany podają wysokość albo intensywność w osobnym paragrafie, wspólnym dla wielu terenów.
    const brakuje = [WYSOKOSC, INTENSYWNOSC].filter((r) => !glowne.some((p) => r.test(p)));
    if (znaleziono && brakuje.length)
      for (const p of paragrafy
        .filter(
          (x) =>
            !dotyczy(x) &&
            !NAZWANY_TEREN.test(x.slice(0, 260)) &&
            !/emitor|ogrzewan|reklam|ogrodze|szyld/i.test(x.slice(0, 700)) &&
            brakuje.some((r) => r.test(x)),
        )
        .slice(0, 2))
        dodaj(skrocParagraf(p, 1200));
  }
  // Bez trafionego terenu nie zalewamy modelu treścią: wystarczą zasady ogólne i lista symboli.
  if (!znaleziono) limitCalosci = Math.min(maks, 2600);
  for (const p of paragrafy.filter((x) => WSKAZNIK_MIEJSC.test(x) && FUNKCJA.test(x)).slice(0, 2)) dodaj(parkowanie(p));
  if (!symbol || !znaleziono)
    for (const p of paragrafy.filter((x) => LIMIT.test(x)).slice(0, 4)) dodaj(skrocParagraf(p, 900));
  return { tresc: czesci.map((c) => c.tekst).join('\n\n'), znaleziono, symbole, czesci };
}

/** Zeskanowany tekst bez znaków „§”: zamiast paragrafu dajemy fragmenty wokół symbolu albo limitów, do przeczytania przez czat. */
function okolice(tekst: string, symbol: string | undefined): string {
  if (!/plan\w* (miejscow|zagospodarowania)/i.test(tekst) || tekst.length < 3000) return '';
  const w = symbol ? wzorSymbolu(symbol) : null;
  const miejsca = [...tekst.matchAll(w ? new RegExp(w.source, 'gu') : new RegExp(LIMIT.source, 'giu'))].map(
    (m) => m.index,
  );
  const wynik: string[] = [];
  let koniec = 0;
  for (const i of miejsca) {
    if (i < koniec || !LIMIT.test(cyframi(tekst.slice(i, i + 1400)))) continue;
    koniec = i + 1400;
    wynik.push(tekst.slice(Math.max(0, i - 150), koniec).trim());
    if (wynik.length === 3) break;
  }
  return wynik.join('\n[…]\n');
}

/** Z długiego paragrafu znikają punkty bez liczb i zakazów (kolory elewacji, sieci); zostają limity z nagłówkami nad nimi. */
function bezPobocznych(p: string): string {
  const wezly: { n: number; tekst: string; nad: number[]; zostaje: boolean }[] = [];
  let stos: number[] = [];
  for (const l of p.split('\n')) {
    const n = /^\s*[-–•]\s/.test(l) ? 4 : poziom(l);
    const ostatni = wezly.at(-1);
    if (n === 9 && ostatni) {
      ostatni.tekst += `\n${l}`;
      continue;
    }
    stos = stos.filter((i) => (wezly[i]?.n ?? 9) < n);
    wezly.push({ n, tekst: l, nad: [...stos], zostaje: n === 0 });
    stos.push(wezly.length - 1);
  }
  const wazny = (t: string) =>
    LIMIT.test(cyframi(t)) || WAZNE.test(t) || /zakaz\p{L}* (zabudow|lokalizacj\p{L}* budyn)/iu.test(t);
  for (const w of wezly) {
    const rodzic = wezly[w.nad.at(-1) ?? -1];
    if (!wazny(w.tekst) && !(rodzic && /:\s*$/.test(rodzic.tekst) && wazny(rodzic.tekst) && /\d/.test(w.tekst)))
      continue;
    w.zostaje = true;
    for (const i of w.nad) if (wezly[i]) (wezly[i] as { zostaje: boolean }).zostaje = true;
  }
  return wezly
    .filter((w) => w.zostaje)
    .map((w) => w.tekst)
    .join('\n');
}

/**
 * Długi paragraf skracamy całymi ustępami. Pierwszeństwo mają te z limitami, dopiero potem reszta o zabudowie;
 * kolejność w wyniku zostaje taka jak w uchwale.
 */
function skrocParagraf(caly: string, limit: number): string {
  if (caly.length <= limit) return caly;
  const p = bezPobocznych(caly);
  if (p.length <= limit) return p;
  const ustepy = p.split(/\n(?=\s*\d+[a-z]?\.\s)/);
  const waga = (u: string, i: number) => (LIMIT.test(cyframi(u)) ? 0 : i === 0 ? 1 : WAZNE.test(u) ? 2 : 3);
  const wybrane = new Map<number, string>();
  let n = 0;
  for (const [i, u] of [...ustepy.entries()].sort((x, y) => waga(x[1], x[0]) - waga(y[1], y[0]) || x[0] - y[0])) {
    if (waga(u, i) === 3) break;
    const wolne = (waga(u, i) === 1 ? Math.min(500, limit) : limit) - (waga(u, i) === 1 ? 0 : n);
    const s = u.length > wolne ? u.slice(0, Math.max(0, wolne)).replace(/\n[^\n]*$/, '') : u;
    if (s.length < 40) break;
    wybrane.set(i, s);
    n += s.length;
  }
  const tresc = [...wybrane]
    .sort((x, y) => x[0] - y[0])
    .map((x) => x[1])
    .join('\n');
  // Gdy początek paragrafu się nie zmieścił, zostaje jego pierwsze zdanie: mówi, którego terenu dotyczy reszta.
  const numer = wybrane.has(0) ? '' : `${naglowek(p).slice(0, 300)} […]\n`;
  return `${numer}${tresc}\n[…]`;
}

/** Z zasad parkowania zostają wskaźniki dla mieszkań, biur, handlu, usług i magazynów. */
function parkowanie(p: string): string {
  const naglowek = p.split('\n', 1)[0]?.match(/^\s*§ ?\d+[a-z]?\.?/)?.[0] ?? '';
  // Punkt zapisany w kilku wierszach składamy w jeden, żeby liczba nie oderwała się od funkcji.
  const punkty: string[] = [];
  for (const l of p.split('\n'))
    if (poziom(l) < 9 || !punkty.length) punkty.push(l.trim());
    else punkty[punkty.length - 1] += ` ${l.trim()}`;
  // Osobne wyliczenie dla rowerów ma te same funkcje i inne liczby, więc całe pomijamy.
  let rowery = false;
  const wskazniki = punkty.filter((x) => {
    if (poziom(x) <= 2) rowery = /rower/i.test(x);
    return !rowery && !/rower/i.test(x) && WSKAZNIK_MIEJSC.test(x) && FUNKCJA.test(x) && x.length < 500;
  });
  return wskazniki.length
    ? `${naglowek} Miejsca postojowe:\n${wskazniki.slice(0, 12).join('\n')}`.trim()
    : skrocParagraf(p, 900);
}
