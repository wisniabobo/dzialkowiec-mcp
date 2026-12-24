import './dopelnienia.js';
import { extractText, getDocumentProxy } from 'unpdf';
import { tekstAktuXml, tekstRtf, toAktXml, toRtf, zArchiwum } from './akt.js';
import { adresyDziennika, czyProjekt, plikZeStronyDziennika } from './dzienniki.js';
import { BladZrodla, sprobuj } from './http.js';
import { odkoduj } from './ogc.js';
import { doPamieci, zPamieci } from './pamiec.js';
import { pobierzPubliczny } from './publiczny.js';
import { toZip } from './zip.js';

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
  /** Tekst z błędami rozpoznawania albo bez polskich liter. Program nie bierze z niego liczb, czyta go czat. */
  uszkodzony?: boolean;
  /** Tekst kolejnych stron uszkodzonego pliku: po nim widać, którą stronę pokazać jako obraz. */
  stronami?: string[];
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
  const pewna = (u: Uchwala) => !u.projekt && !u.uszkodzony;
  const gotowe = () => naj.w.znaleziono && pewna(naj.u);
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
      ? w.znaleziono && !pewna(naj.u) && pewna(r.dane)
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

const wDrodze = new Map<string, Promise<Uchwala>>();
/** Ile uchwał właśnie się pobiera; na tej podstawie wiadomo, czy wolno zacząć kolejną z wyprzedzeniem. */
export const pobieraneUchwaly = (): number => wDrodze.size;

/** Tekst uchwały z pliku albo strony. Pytania o tę samą uchwałę, zadane w trakcie pobierania, czekają na jeden plik. */
export function wczytajUchwale(podany: string): Promise<Uchwala> {
  const url = plikZeStronyDziennika(podany) ?? podany;
  const trwa = wDrodze.get(url);
  if (trwa) return trwa;
  const p = zPamieciAlboSieci(url).finally(() => wDrodze.delete(url));
  wDrodze.set(url, p);
  return p;
}

/** Pliki PDF zostają w pamięci na dysku, strony czytamy za każdym razem. */
async function zPamieciAlboSieci(url: string): Promise<Uchwala> {
  const klucz = `uchwala-2:${url}`;
  const byla = await zPamieci<Uchwala>(klucz, MIESIAC);
  if (byla) return byla;
  const u = await pobierzUchwale(url);
  if (u.strony) await doPamieci(klucz, u);
  return u;
}

async function pobierzUchwale(url: string): Promise<Uchwala> {
  const p = await pobierzPubliczny(url);
  const { typ, url: koncowy } = p;
  let { dane } = p;
  // O formacie decyduje treść: urzędy opisują PDF jako „attachment”, a uchwałę potrafią spakować do ZIP-a.
  if (toZip(dane)) {
    const a = zArchiwum(dane);
    if (!a) throw new BladZrodla('Uchwała', 'w archiwum ZIP nie ma pliku z tekstem uchwały', 415);
    if ('tekst' in a)
      return { url: koncowy, tekst: wyczysc(a.tekst), strony: 1, pliki: [], projekt: czyProjekt(a.tekst) };
    dane = a.pdf;
  }
  if (toRtf(dane)) {
    const t = tekstRtf(dane);
    return { url: koncowy, tekst: wyczysc(t), strony: 1, pliki: [], projekt: czyProjekt(t) };
  }
  if (dane.toString('latin1', 0, 5) === '%PDF-') {
    const pdf = await getDocumentProxy(new Uint8Array(dane));
    const { text, totalPages } = await extractText(pdf, { mergePages: false });
    const tekst = text.join('\n');
    // Skan albo czcionka bez tabeli znaków: litery widać na stronie, ale w tekście są krzaki.
    const krzaki = tekst.length > 2000 && !/zabudow|teren|uchwa|przeznacz/i.test(tekst);
    if (krzaki || tekst.replace(/\s/g, '').length < 60 * Math.min(totalPages, 5))
      return { url: koncowy, tekst: '', strony: totalPages, pliki: [], skan: true };
    const czysty = wyczysc(tekst);
    return {
      url: koncowy,
      tekst: czysty,
      strony: totalPages,
      pliki: [],
      projekt: czyProjekt(tekst),
      ...(uszkodzonyTekst(czysty) ? { uszkodzony: true, stronami: text.map((x) => x.replace(/\s+/g, ' ')) } : {}),
    };
  }
  if (/xml|octet|attachment/i.test(typ) || !typ) {
    const xml = dane.toString('utf8');
    if (toAktXml(xml))
      return { url: koncowy, tekst: wyczysc(tekstAktuXml(xml)), strony: 1, pliki: [], projekt: czyProjekt(xml) };
  }
  if (/html|xml|text/i.test(typ)) {
    const kodowanie =
      /charset=["']?([\w-]+)/i.exec(typ)?.[1] ?? /charset=["']?([\w-]+)/i.exec(dane.toString('latin1', 0, 3000))?.[1];
    const html = new TextDecoder(
      /^(iso-8859-2|windows-1250|utf-8)$/i.test(kodowanie ?? '') ? kodowanie : 'utf-8',
    ).decode(dane);
    const zPortalu = await plikiPortalu(koncowy, html);
    if (zPortalu) return { url: koncowy, tekst: '', pliki: zPortalu };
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

interface PlikPortalu {
  Id: number;
  Name?: string;
  TypeDescription?: string;
}

/**
 * Portale „Prawo miejscowe” wielu miast to pusta strona, którą dopiero przeglądarka wypełnia treścią. Adres pliku
 * uchwały podaje ich publiczne API; numer instytucji w pytaniu nie ma znaczenia, właściwy jest w odpowiedzi.
 */
export async function plikiPortalu(
  adres: string,
  html: string,
  pobierz: (url: string) => Promise<{ dane: Buffer }> = pobierzPubliczny,
): Promise<Uchwala['pliki'] | null> {
  const u = new URL(adres);
  const nr = u.pathname.match(/^\/[^/]+\/document\/(\d+)/)?.[1];
  if (!nr || !html.includes('InstitutionCodeName')) return null;
  const r = await sprobuj(pobierz(`${u.origin}/api/documents/1/details/${nr}/null`));
  if (!r.ok) return [];
  try {
    const d = JSON.parse(r.dane.dane.toString('utf8')) as {
      InstitutionId?: number;
      ActNumber?: string;
      Files?: PlikPortalu[];
    };
    return (d.Files ?? [])
      .filter((f) => Number.isInteger(f.Id) && !/załącznik/i.test(f.TypeDescription ?? ''))
      .map((f) => ({
        opis: `Treść uchwały ${d.ActNumber ?? ''}`.trim(),
        url: `${u.origin}/api/file/${d.InstitutionId ?? 1}/${f.Id}`,
      }));
  } catch {
    return [];
  }
}

/**
 * Tekst, w którym nie można ufać liczbom: rozpoznany ze skanu („rea7izacji”, „25%o”) albo bez polskich liter
 * („wrze nia”). W dobrym pliku takich zlepków jest mniej niż 1 na 5000 słów, a polskich liter ponad 3%.
 */
export function uszkodzonyTekst(t: string): boolean {
  const slowa = t.match(/[\p{L}\d]+/gu) ?? [];
  if (slowa.length < 400) return false;
  const zepsute = slowa.filter((s) => /\p{Ll}{2}[\p{Lu}\d]\p{Ll}{2}/u.test(s)).length;
  const polskie = t.match(/[ąćęłńóśźż]/giu)?.length ?? 0;
  return zepsute > Math.max(5, slowa.length / 500) || polskie / (t.match(/\p{L}/gu)?.length ?? 1) < 0.015;
}

/**
 * Strony uszkodzonego pliku z zapisami o terenie. Najpierw szukamy tej, na której zaczyna się znaleziony paragraf,
 * a gdy przekręcone znaki to udaremnią, tej, gdzie symbol pada najczęściej. Paragraf zwykle przechodzi na następną.
 */
export function stronyTerenu(u: Uchwala, w: WyciagUchwaly, symbol: string): number[] {
  const strony = u.stronami ?? [];
  const wzor = wzorSymbolu(symbol);
  const wiersz = w.znaleziono ? w.tresc.split('\n').find((l) => wzor.test(l) && l.length > 25) : undefined;
  const trafiona = wiersz
    ? strony.findIndex((s) => s.includes(wiersz.replace(/^\s*\S{1,3}[.)]\s*/, '').slice(0, 45)))
    : -1;
  const ile = strony.map((s) => s.match(new RegExp(wzor.source, 'gu'))?.length ?? 0);
  const najwiecej = Math.max(0, ...ile);
  const nr = trafiona >= 0 ? trafiona : najwiecej ? ile.indexOf(najwiecej) : -1;
  return nr < 0 ? [] : [nr + 1, nr + 2].filter((n) => n <= strony.length);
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
/**
 * Druga rodzina zepsutych plików: „wysokoĞü zabudowy”, „usáug”, „20q”. Liter Ċ, Ī, Ğ, Ĕ i Ĩ nie ma w polskim, więc
 * gdy jest ich dużo, wiadomo, z czym mamy do czynienia. Pojedyncze „ü” albo „á” bywa w obcym nazwisku.
 */
const KRZAKI_2: Record<string, string> = Object.fromEntries(
  ['Ċę', 'áł', 'Īż', 'Ğś', 'üć', 'Ĕń', 'Ĩź', 'àŁ', 'ēŃ', 'ĝŚ'].map(([z = '', na = '']) => [z, na]),
);
export function naprawLitery(t: string): string {
  if ((t.match(/[ĊĪĞĔĨ]/g)?.length ?? 0) >= 20)
    return t.replace(/[ĊáĪĞüĔĨàēĝ]/g, (z) => KRZAKI_2[z] ?? z).replace(/(?<=\d)q(?!\p{L})/gu, '°');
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

/**
 * Symbol terenu bywa pisany „1MW”, „1 MW”, „1.MW” albo „MW.1”. Dopasowanie nie łapie „11MW”, „1MWU” ani symboli
 * złożonych: „1MN-U”, „1MNW-MWW” i „2U,MN” to inne tereny niż „1MN”, „1MNW” i „2U”.
 */
export function wzorSymbolu(symbol: string): RegExp {
  const czesci = symbol.trim().match(/\d+|\p{Lu}+\p{Ll}*|\p{Ll}+|[^\s\p{L}\d.]/gu) ?? [symbol];
  const srodek = czesci.map((c) => c.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')).join('[\\s.\\-]*');
  // Same litery („MW”) to nie „MW-1” ani „MW.1”.
  const numer = /\d/.test(symbol) ? '' : '(?![-–.]?\\d)';
  return new RegExp(
    `(?<![\\p{L}\\d])(?<!\\p{Lu}[-–/,])${srodek}(?![\\p{L}\\d])(?!\\.\\d)(?![-–/,]\\p{Lu})${numer}`,
    'u',
  );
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

/**
 * Rozpoznaje teren w tekście: po symbolu, w zakresie „1MN–9MN” albo po symbolu całej grupy, bo „w terenach MN”
 * dotyczy także 4MN. Liczba pojedyncza („dla terenu U”) to już osobny teren, a nie grupa;
 * „3MWU(MN)” nie mówi o terenach MN: nawias należy do cudzego symbolu. MWU-1 też nie należy do MWU, bo to nazwy dwóch rodzajów terenu.
 */
export function oTerenie(symbol: string): { wprost: (t: string) => boolean; dotyczy: (t: string) => boolean } {
  const s = symbol.replace(/\s/g, '');
  const wzor = wzorSymbolu(symbol);
  const litery = s.match(/^\d+\.?(\p{L}.*)$/u)?.[1] ?? s.match(/^(.*\p{L})\.?\d+$/u)?.[1];
  const grupa = litery
    ? new RegExp(
        `(?:[Tt]eren(?:y|ów|om|ach|ami)|symbolami)[^.;:]{0,120}?(?<!\\d[a-z]?[-–.\\s]?)(?<!\\p{L}\\()${wzorSymbolu(litery).source}(?!\\s\\d)`,
        'u',
      )
    : null;
  const wprost = (t: string) => wzor.test(t) || wZakresie(t, symbol);
  return { wprost, dotyczy: (t) => wprost(t) || !!grupa?.test(t) };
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
  t
    .replace(new RegExp(`(?<!\\p{L})(${SLOWNIE})(?=\\s+(?:(?:pełn|now|nadziemn)\\p{L}+\\s+)?kondygnacj)`, 'giu'), (x) =>
      String(CYFRY[x.toLowerCase()] ?? x),
    )
    // Przy miejscach postojowych jedynka jest już wskaźnikiem: „jedno stanowisko na jedno mieszkanie”.
    .replace(new RegExp(`(?<!\\p{L})(jedno|jednego|półtora|${SLOWNIE})(?=\\s+(?:miejsc|stanowisk))`, 'giu'), (x) =>
      /^jedn/i.test(x) ? '1' : /^pół/i.test(x) ? '1,5' : String(CYFRY[x.toLowerCase()] ?? x),
    );

/** `\w` w JavaScripcie nie zna polskich liter: gubi „ó” w „terenów” i „ć” w „wysokość”. Tu już je zna. */
export const pl = (r: RegExp): RegExp => new RegExp(r.source.replaceAll('\\w', '[\\p{L}\\d]'), `${r.flags}u`);

/** Zapis z liczbą, który da się wpisać do obliczeń. „Niska intensywność” w nazwie terenu nim nie jest. */
const LIMIT = pl(
  /(wskaźnik\w* intensywności|intensywnoś\w+ zabudowy)[^§]{0,120}?\d|(wysokoś\w+|biologicznie czynn|(?:powierzchni|procent|wskaźnik|udział)\w* zabudowy|kondygnacj)[^§]{0,200}?\d+([.,]\d+)?\s*(%|m\b|m²|m2|kondygn)/i,
);
const WYSOKOSC = /wysokoś[^§]{0,200}?\d+([.,]\d+)?\s*m\b/i;
const INTENSYWNOSC = pl(/intensywnoś\w* zabudowy[^§]{0,160}?\d|powierzchni\w* zabudowy[^§]{0,200}?\d+\s*%/i);
const WAZNE =
  /intensywnoś|wysokoś[ćc]i? (zabudowy|budynk)|(?:maks|najwyższ|dopuszczaln)\S* wysokoś|wysokoś[ćc]:|biologicznie czynn|powierzchni(a|ę|i)? zabudowy|miejsc (parkingow|postojow|do parkowania)|stanowisk|lini[eaię] zabudowy|kondygnacj|geometri|przeznaczeni|kąt\S* nachyl|połac|okap|dach\S* (?:\S+ ){0,3}?(?:płask|strom|\S*spad|symetr|dowoln)|(?:płask|strom|\S*spadow|dowoln)\S* (?:\S+ )?dach|(?:kształt|form)\S* dach|(?<!\S)dachy:|(?:jed\S+|(?<!\d)1) (?:\S+ )?(?:budyn\S*|dom\S*) (?:mieszkaln|jednorodzin)|podpiwnicz|elewacj\S* frontow|szerokoś\S* (?:\S+ )?front|front\S* dział/i;
/** Zdanie, które mówi, jaki ma być dach: „dachy spadziste o nachyleniu do 45°”, „dachy płaskie”. Kolor nim nie jest. */
const KSZTALT_DACHU = pl(
  /dach\w*(?:\s+[^\s.;]+){0,12}?\s*(?:płask|\w*spad(?:ow|zist)|strom|symetryczn|kopert|naczółk|mansard)|(?:płask|\w*spad(?:ow|zist)|strom)\w*\s+(?:\w+\s+)?dach|(?:kąt\w*|nachyleni\w*|pochyleni\w*)(?:\s+[^\s.;]+){0,6}?\s+(?:dach|połaci)|(?:dach|połaci)\w*(?:\s+[^\s;]+){0,8}?\s+(?:nachyleni|kąt)/i,
);
/** Zasady dachu tylko dla części planu albo dla starych budynków nie są zasadami terenu. */
const DACH_GDZIE_INDZIEJ = pl(
  /stref|konserwator|zabytk|dziedzictw|istniejąc|przebudow|ogrodze|reklam|szyld|garaż|gospodarcz|wiat|tymczasow|zagrodow/i,
);
const tylkoGdzieIndziej = (t: string): boolean =>
  DACH_GDZIE_INDZIEJ.test(t.split(/nie dotyczy|wyjątkiem|wyłączeniem/i)[0] ?? t);
/** Objaśnienie pojęć: „dach płaski – dach o nachyleniu do 10°” niczego jeszcze nie nakazuje. */
const SLOWNIK = pl(/ilekroć|rozumieć|definicj|pojęci|określeni\w* (?:użyt|stosowan)|oznacza(?:ją)?\s*:/i);
/** Wskaźnik miejsc postojowych: „1,2 miejsca na 1 mieszkanie”, „30 miejsc na 1000 m²”, „1 m.p. na 1 mieszkanie”. */
const WSKAZNIK_MIEJSC =
  /\d[^§;]{0,60}?(miejsc|stanowisk|m\. ?p\.)[^§;]{0,60}?\bna\s+(każd|jed|1 |\d+)|(miejsc|stanowisk)[^§;]{0,80}?\d[^§;]{0,30}?\bna\s+(każd|jed|1 |\d+)/i;
/** Funkcje, o które chodzi przy koncepcji; żłobki i cmentarze pomijamy. */
const FUNKCJA = /mieszkan|jednorodzinn|wielorodzinn|biur|handl|sprzedaż|usług|magazyn|produkc/i;

/**
 * Zakaz stawiania budynków: „zakaz lokalizacji nowych budynków na działce”, „zakazuje się zabudowy”. Zakaz częściowy
 * („budynków gospodarczych”, „zabudowy balkonów”, „zabudowy w pasie 10 m”) nim nie jest, dlatego po rzeczowniku
 * musi kończyć się zdanie albo zaczynać wyjątek.
 */
export const ZAKAZ_BUDOWY = pl(
  /(?:zakaz(?:uje|ano)?|nie dopuszcza|nie zezwala|wyklucza)(?: się)?(?: na)?:?\s+(?:[-–•]\s+|[a-z]\)\s+|\d\)\s+)?(?:(?:lokaliz\w+|lokacji|budow[ya]|sytuowania|realizacj[ię]|wznoszenia|wprowadzania|stawiania|możliwoś\w+)\s+){0,2}(?:(?:now\w+|jakich\w+|wszel\w+|wszystkich|trwałych|trwałej)\s+){0,2}(?:zabudow[yę]|zabudowywania|budynków|obiektów kubaturowych|obiektów budowlanych)(?:\s+(?:kubaturow\w+|budynkami|terenu|terenów|działki|działek|na (?:tym |całym |przedmiotowym )?(?:terenie|działce|działkach|obszarze))){0,2}\s*(?:[;.]|,?\s+(?:za?\s+)?(?:wyjątkiem|wyłączeniem)|,?\s+oprócz|$)/i,
);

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
/** „Symbolem ogólnym MW”, „symbolem przeznaczenia 1MN”. */
const RODZAJ_SYMBOLU = '(?:(?:przeznaczenia|(?:ogóln|literow|cyfrow|podstawow)\\p{L}*)\\s+)?';
export const NAZWANY_TEREN = new RegExp(
  `(?:(?:[Tt]eren|[Oo]bszar)\\p{L}*:?\\s+(?:o?znaczon\\p{L}+\\s+)?(?:na rysunku planu\\s+)?(?:symbol\\p{L}*:?\\s+${RODZAJ_SYMBOLU})?|symbol\\p{L}*:?\\s+${RODZAJ_SYMBOLU})[„"”']?(?:od\\s+)?(?:\\d{1,3}\\s?[-–—]\\s?)?${SYMBOL_W_TEKSCIE}`,
  'u',
);
/** Punkt, który zaczyna się od symbolu: „b) 34MW,U i 35MW,U – do czterech kondygnacji”. */
export const ZACZYNA_SYMBOLEM =
  /^\s*(?:\d+[a-z]?[).]|[a-z]{1,2}\)|[-–•])\s*(?:dla )?(?:\d[\d.]{0,7}[-_.\s]?[A-ZŁŚŻ]{1,5}|[A-ZŁŚŻ]{1,5}[.\s]?\d)[a-z]{0,2}(?![\p{L}\d]*[a-ząćęłńóśźż])/u;
/** „16 m, z wyjątkiem terenu MW.3”: nazwany jest inny teren, ale zasada dotyczy właśnie pozostałych. */
export const WYJATEK = pl(
  /(wyjątkiem|wyłączeniem|oprócz|poza|nie dotycz\w+|inn\w+ niż)\s+(\w+\s+){0,3}([Tt]eren|[Oo]bszar|\d{0,3}[A-ZŁŚŻ]{1,5}[.\d])|pozostał\w+ ([Tt]eren|[Oo]bszar)/,
);

/** Ustęp, od którego zaczynają się zapisy terenu, a nie taki, który tylko go wspomina („dojazd z terenu 1KDD”). */
const OTWIERA_TEREN = new RegExp(
  `^\\s*\\.?\\d*[a-z]?\\.\\s*(?:Przeznaczenie terenu:?\\s*)?(?:Dla|Na|W|[TO]\\p{L}+|Wyznacza się|Ustala się)\\s?.{0,120}?${NAZWANY_TEREN.source}`,
  'u',
);
/** Wzmianka o drodze albo sąsiedzie w nagłówku ustępu: „8. Obsługa komunikacyjna z ciągu pieszo-jezdnego 3CPJ”. */
const MIMOCHODEM = pl(
  /^\s*(?:§ ?\d+[a-z]?\.?\s*)?(?:\d+[a-z]?\.\s*)?(?:obsług\w* komunikacyjn|dostępnoś|powiązani|dojazd|dojści|staw(?:k|ek)|wysokość staw|opłat)/i,
);
/** Stawka opłaty planistycznej („w wysokości 30%”) to nie limit zabudowy. */
const bezOplat = (p: string): string =>
  p
    .split(/(?<=[.;])/)
    .filter((z) => !/staw(?:k|ek)|wzrost\p{L}* wartości|opłat\p{L}* planistyczn/iu.test(z))
    .join('');

/** Skróty i zapisy, które znaczą to samo co pełne zdanie. */
const ujednolic = (t: string): string =>
  t
    // Znaki wyliczenia z edytorów: „᠆”, „•”, „▪”, „−”. Bez zamiany na myślnik całe wyliczenie wygląda na jedno zdanie.
    .replace(/^([ \t]*)[᠆•·▪◦●○■□►▸‣⁃∙‒−](?=\s)/gmu, '$1-')
    .replace(/(?<!\p{L})w\. ?i\. ?z\.?(?=\s)/giu, 'wskaźnik intensywności zabudowy')
    // „max. % powierzchni zabudowanej - 40” i „min./max. wskaźnik intensywności – 0,8/1,2”.
    .replace(/(%[ \t]+powierzchni[^\d;%,\n]{3,60}?[-–:]\s*\d+(?:[.,]\d+)?)(?![\d%]|[.,]\d)/gi, '$1%')
    .replace(/(min\.?\s*\/\s*ma(?:x|ks)\.?[^\d\n]{3,60}\d+[.,]\d+)\s*\/\s*(?=\d)/gi, '$1–');

/**
 * Tabela „numer, ustalenie, wartość” z planów sprzed lat: po wyjęciu z PDF-a każdy wiersz zaczyna się kolejnym numerem,
 * jednostka stoi w nazwie, a wartość na końcu. Taki wiersz zamieniamy na zwykły punkt: „wysokość zabudowy: 35 m”.
 */
function wiersze(t: string): string[] {
  const linie = t.split('\n');
  const wynik: string[] = [];
  for (let i = 0; i < linie.length; i++) {
    const tabela: string[] = [];
    let k = i;
    for (; k < linie.length; k++) {
      const l = linie[k] as string;
      const nr = /^\s*(\d{1,2}) ?(?=\p{L}{3})/u.exec(l);
      if (nr && Number(nr[1]) === tabela.length + 1) tabela.push(l.slice(nr[0].length));
      else if (!tabela.length || poziom(l) < 9) break;
      else tabela[tabela.length - 1] += ` ${l}`;
    }
    const wartosci = tabela.map((w) => {
      const m = w.length < 400 ? /\s(\d+(?:[.,]\d+)?)\s*$/.exec(w) : null;
      return m && { nazwa: w.slice(0, m.index), v: m[1] };
    });
    if (tabela.length < 3 || wartosci.filter(Boolean).length < tabela.length / 2) {
      wynik.push(linie[i] as string);
      continue;
    }
    for (const w of wartosci) {
      if (!w) continue;
      const { nazwa, v } = w;
      const j = /[[(]\s*(%|m2|m²|m)(?![\p{L}\d²])/u.exec(nazwa)?.[1] ?? '';
      wynik.push(`– ${nazwa.replace(/[[(][^)\]]*[)\]]/g, '').trim()}: ${v}${j === '%' ? '%' : ` ${j}`}`);
    }
    i = k - 1;
  }
  return wynik;
}

/** „§ 30. 1. Dla terenu 1ZP…” dzielimy na paragraf i ustęp, żeby ustęp 25. o innym terenie nie wyglądał na jego część. */
const zUstepami = (p: string): string => p.replace(/^(§ ?\d+[a-z]?\.?)\s+(?=\d+[a-z]?\.\s)/, '$1\n');

/**
 * Jak `poziom`, ale z tiretami jako najniższym piętrem: „- na terenie 3MN-U maksymalna wysokość 9 m”. Myślnik z liczbą
 * na początku wiersza bywa też dalszym ciągiem zdania: „dla terenów 1U, 2U, 3U / – 12,0 m”.
 */
export const pietro = (l: string, poprzedni = ''): number => {
  if (!/^\s*[-–•]\s/.test(l)) return poziom(l);
  return /^\s*[-–]\s+\d/.test(l) && poprzedni.trim() && !/[;:,.)”]\s*$/.test(poprzedni) ? 9 : 4;
};

/**
 * Usuwa z paragrafu ustępy i punkty, które wprost mówią o innych terenach: „a) w terenach MW.1, MW.2: 16 m”.
 * Zostaje wszystko, co dotyczy wskazanego terenu albo wszystkich.
 */
function tylkoTenTeren(p: string, dotyczy: (t: string) => boolean): string {
  const linie = p.split('\n').filter((l) => !/^[\s–—_-]*$/.test(l));
  let pomijany = 9;
  // Ustęp bez symbolu ciągnie temat poprzedniego: „1. Dla terenu 2MN…: 2. Ustala się wysokość do 9 m”. Dzieje się tak
  // tylko wtedy, gdy cudzy teren otwiera cały paragraf. Wtrącony ustęp o sąsiedzie nie zmienia tematu dalszych.
  let oInnym = false;
  let otwieraInny: boolean | undefined;
  return linie
    .filter((l, i) => {
      const n = pietro(l, linie[i - 1]);
      if (n === 0) {
        oInnym = false;
        otwieraInny = undefined;
      }
      if (n > 0 && n < 9 && n <= pomijany) {
        // Punkt ciągnie się do następnego numeru; lista symboli bywa złamana na kilka wierszy.
        let k = i + 1;
        while (k < linie.length && k < i + 6 && pietro(linie[k] as string, linie[k - 1]) === 9) k++;
        const punkt = linie.slice(i, k).join(' ').slice(0, 320);
        const nazwany = NAZWANY_TEREN.test(punkt) || ZACZYNA_SYMBOLEM.test(punkt);
        const cudzy = nazwany && !WYJATEK.test(punkt) && !dotyczy(punkt);
        if (n === 1) {
          const otwiera = OTWIERA_TEREN.test(punkt);
          otwieraInny ??= otwiera && cudzy;
          if (otwiera) oInnym = cudzy && otwieraInny;
        }
        pomijany = cudzy || (n === 1 && !nazwany && oInnym) ? n : 9;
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

/** Początek paragrafu albo karty terenu. Odesłanie na początku wiersza („§ 15 uchwały”, „§ 8 ust. 2”) nim nie jest. */
const POCZATEK_PARAGRAFU =
  /\n(?=\s*(?:§ ?\d+[a-z]?\.?(?!\s*(?:ust\.|pkt|lit\.|uchwał|niniejsz|otrzymuj|(?:oraz|i|lub|do|w|z)\s|[,;)–-]))|(?:(?:\d+[.)]\s*)?KARTA TERENU|\d+[.)]\s*Karta terenu)(?!\p{L})))/u;
/** Numery paragrafów rosną. „§ 15.” w środku § 20 to dalszy ciąg zdania „zgodnie z ustaleniami § 15.”. */
function podzielNaParagrafy(t: string): string[] {
  const wynik: string[] = [];
  let ostatni = 0;
  for (const p of t.split(POCZATEK_PARAGRAFU)) {
    const nr = Number(/^\s*§ ?(\d+)/.exec(p)?.[1] ?? 0);
    if (nr > 1 && nr < ostatni && wynik.length) {
      wynik[wynik.length - 1] += `\n${p}`;
      continue;
    }
    wynik.push(p);
    if (nr) ostatni = nr;
  }
  return wynik;
}

const SYMBOL_WIERSZA = '\\d{1,3}\\s?[A-Z]{1,4}[a-z]{0,2}(?:[/,-][A-Z]{1,4}[a-z]{0,2})*';
/** „2MWU 1. Dla istniejącej zabudowy…”: tak zaczyna się w tabeli wiersz o kolejnym terenie. */
const WIERSZ_TERENU = new RegExp(
  `^\\s*(${SYMBOL_WIERSZA}(?:\\s*[,;]\\s*${SYMBOL_WIERSZA})*)[,;]?\\s+(1[.)]\\s+\\p{Lu}.*)$`,
  'u',
);
const SAME_SYMBOLE = new RegExp(`^\\s*${SYMBOL_WIERSZA}(?:\\s*[,;]\\s*${SYMBOL_WIERSZA})*[,;]?\\s*$`, 'u');
/**
 * Paragraf, który jest tabelą „symbol terenu | ustalenia”, dzielimy na osobne paragrafy. Inaczej punkty 3 i 4 z wiersza
 * o cudzym terenie uchodziłyby za nasze.
 */
function zTabeliTerenow(p: string): string[] {
  const linie = p.split('\n');
  const starty = linie.flatMap((l, i) => (WIERSZ_TERENU.test(l) ? [i] : []));
  if (starty.length < 2) return [p];
  const numer = /^\s*§ ?\d+[a-z]?\.?/.exec(p)?.[0].trim() ?? '§';
  const wiersze = starty.map((od, k) => {
    const [, symbole = '', pierwszy = ''] = WIERSZ_TERENU.exec(linie[od] as string) ?? [];
    const reszta = linie.slice(od + 1, starty[k + 1]);
    // „1U,MW, / 2U,MW, / 3U,MW” w wąskiej kolumnie rozlewa się na kilka wierszy pod pierwszym zdaniem.
    const dalsze = reszta.slice(0, 10).filter((l) => SAME_SYMBOLE.test(l));
    const tresc = reszta.filter((l, i) => i >= 10 || !SAME_SYMBOLE.test(l));
    const nazwa = [symbole, ...dalsze].map((s) => s.trim().replace(/[,;]$/, '')).join(', ');
    return `${numer} Dla terenów oznaczonych symbolami ${nazwa} ustala się:\n${[pierwszy, ...tresc].join('\n')}`;
  });
  return [linie.slice(0, starty[0]).join('\n'), ...wiersze];
}

/** Zapisy jednego terenu w osobnej karcie: „10. KARTA TERENU NR 010 1) SYMBOL I NR TERENU: 5U”. */
const KARTA =
  /^\s*(?:§ ?\d+[a-z]?\.?\s*)?(?:(?:\d+[.)]\s*)?KARTA TERENU|\d+[.)]\s*Karta terenu|Karta terenu)(?!\p{L})/u;

/** Zdanie otwierające ustęp: do pierwszego punktu wyliczenia albo następnego ustępu. */
export function naglowek(u: string): string {
  // Symbol stoi w karcie w jednym z pierwszych wierszy, przed przeznaczeniem.
  if (KARTA.test(u))
    return (
      u
        .slice(0, 700)
        .split(/przeznaczeni/i)[0]
        ?.replace(/\n/g, ' ') ?? ''
    );
  const [pierwszy = '', drugi = ''] = u.split(/\n(?=\s*(?:\d+[a-z]?[.)]|[a-ząćęłńóśźż]{1,2}\)|[-–•])\s)/);
  return (pierwszy.length < 40 ? `${pierwszy} ${drugi}` : pierwszy).slice(0, 1500);
}

const jedenWiersz = (t: string): string => t.replace(/\s+/g, ' ');

/** Tyle znaków wyciągu czeka na zasady parkowania. */
const NA_PARKING = 1300;
const ustepy = (p: string): string[] => p.split(/\n(?=\s*\d+[a-z]?\.\s)/);

/** Z całej uchwały wybiera to, co potrzebne do obliczeń: ustalenia dla terenu i zasady parkowania. */
export function wyciagZUchwaly(calosc: string, symbol: string | undefined, maks = 6000): WyciagUchwaly {
  const tekst = calosc.replace(/\n{2,}/g, '\n');
  // Strona urzędu bez ani jednego paragrafu to tylko menu i odnośniki.
  if (!/§ ?\d|KARTA TERENU/.test(tekst))
    return { tresc: okolice(tekst, symbol), znaleziono: false, symbole: [], czesci: [] };
  const { wprost, dotyczy } = symbol ? oTerenie(symbol) : { wprost: () => false, dotyczy: () => false };
  const surowe = podzielNaParagrafy(bezUwag(tekst))
    .flatMap((p) => zTabeliTerenow(p.trim()))
    .map((p) => wiersze(ujednolic(zUstepami(p))).join('\n'));
  // „§ 22. Dla terenu, o którym mowa w § 21, ustala się…”: dopisujemy w nawiasie symbol, o który chodzi.
  const paragrafy = surowe.map((p) =>
    p.replace(
      /^(§[\s\S]{0,160}?teren\p{L}*,? o któr\p{L}+ mowa w § ?(\d+[a-z]?))(?![\d\p{L}])/u,
      (odeslanie, _, nr: string) => {
        const cel = surowe.find((x) => new RegExp(`^§ ?${nr}(?![\\d\\p{L}])`, 'u').test(x));
        return symbol && cel && ustepy(cel).some((u) => dotyczy(naglowek(u))) ? `${odeslanie} [${symbol}]` : odeslanie;
      },
    ),
  );
  const symbole = [
    ...new Set(
      tekst.match(
        /(?<![\p{L}\d.])(?:\d{1,3}[. ]?)?(?:MW|MN|MU|MNU|MWU|MWW|MNW|MWN|UM|U|UP|UO|UH|UMW|P|ZP|MM)[a-z]?(?:\([a-z,]+\)|(?:[/,-][A-Z]{1,3}[a-z]?){1,2})?(?:\.?\d{1,3})?(?![\p{L}\d])/gu,
      ) ?? [],
    ),
  ]
    .filter((s) => s.length > 1)
    .slice(0, 40);
  const czesci: WyciagUchwaly['czesci'] = [];
  let dlugosc = 0;
  let limitCalosci = maks;
  const linie = (t: string) => t.split('\n').flatMap((l) => (l.trim().length > 12 ? [l.trim()] : []));
  /** Karta terenu bywa jednocześnie „paragrafem o terenie” i „zasadami parkowania”. Drugi raz tylko zajmuje miejsce. */
  const powtorka = (s: string): boolean =>
    czesci.some((c) => {
      const byly = new Set(linie(c.tekst));
      const nowe = linie(s);
      return c.tekst === s || (nowe.length > 2 && nowe.every((l) => byly.has(l) || !/\d|dach/i.test(l)));
    });
  const dodaj = (s: string, oTerenie = false) => {
    if (!s || dlugosc + s.length > limitCalosci || powtorka(s)) return;
    czesci.push({ tekst: s, oTerenie });
    dlugosc += s.length;
  };
  let znaleziono = false;
  /** „Dla terenu, o którym mowa w § 21”: cudzy teren bez symbolu. Gdy § 21 jest o naszym, symbol dopisaliśmy wyżej. */
  const oWskazanym = (p: string) =>
    /teren\S* o któr\S+ mowa w § ?\d/i.test(p.slice(0, 200).replace(',', '')) && !dotyczy(p.slice(0, 300));
  /** Paragraf zaczyna się od innego terenu, więc jego zasady nie są wspólne. */
  const oInnym = (p: string) =>
    !!symbol && (KARTA.test(p) || NAZWANY_TEREN.test(naglowek(p).slice(0, 400))) && !dotyczy(naglowek(p));
  if (symbol) {
    const trafione = paragrafy.filter(dotyczy).map((p) => tylkoTenTeren(p, dotyczy));
    const maLimit = (p: string) => LIMIT.test(cyframi(bezOplat(p))) || ZAKAZ_BUDOWY.test(p.replace(/\s+/g, ' '));
    // Paragraf jest o tym terenie, gdy wymienia go w nagłówku swoim albo ustępu. Sama wzmianka w środku
    // („garaż wspólny z terenem 1MW”) nie wystarcza, bo limity obok dotyczą wtedy czegoś innego.
    const wNaglowku = trafione.filter(
      (p) => maLimit(p) && ustepy(p).some((u) => dotyczy(naglowek(u)) && !MIMOCHODEM.test(naglowek(u))),
    );
    /** „2) dla terenów HZP/1 MW, HZP/2 MW:” z limitami w podpunktach albo „- MW.1: 16 m” w jednym wierszu. */
    const wPunkcie = (p: string): boolean => {
      const l = p.split('\n');
      return l.some((x, i) => {
        if (dotyczy(x) && /[:–-]\s*\d+([.,]\d+)?/.test(x.replace(wzorSymbolu(symbol), ''))) return true;
        const n = poziom(x);
        if (n < 2 || n > 3) return false;
        const koniec = (warunek: (m: number) => boolean) => {
          const k = l.slice(i + 1).findIndex((y) => warunek(poziom(y)));
          return l.slice(i, k < 0 ? undefined : i + 1 + k).join('\n');
        };
        const czolo = koniec((m) => m < 9);
        return NAZWANY_TEREN.test(czolo) && dotyczy(czolo) && maLimit(koniec((m) => m <= n));
      });
    };
    const wWierszu = trafione.filter((p) => !wNaglowku.includes(p) && maLimit(p) && wPunkcie(p));
    // Najpierw paragraf właśnie o tym terenie i z największą liczbą limitów, potem zasady dla całej grupy terenów.
    const waga = (p: string): number =>
      (wprost(naglowek(p)) ? 4 : 0) +
      (ustepy(p).some((u) => wprost(naglowek(u))) ? 2 : 0) +
      [WYSOKOSC, INTENSYWNOSC, /biologicznie[^§]{0,120}?\d+\s*%/i, /kondygnacj/i].filter((r) => r.test(cyframi(p)))
        .length;
    const glowne = [
      ...wNaglowku
        .map((p) => ({ p, w: waga(p) }))
        .sort((a, b) => b.w - a.w)
        .map((x) => x.p),
      ...wWierszu,
    ];
    znaleziono = glowne.length > 0;
    for (const p of (glowne.length ? glowne : trafione).slice(0, 4)) {
      // Reszta miejsca należy się zasadom parkowania, które prawie zawsze stoją w osobnym paragrafie.
      const wolne = limitCalosci - NA_PARKING - dlugosc;
      if (wolne > 500) dodaj(skrocParagraf(p, glowne.length ? Math.min(4200, wolne - 40) : 900), true);
    }
    // Starsze plany podają wysokość albo intensywność w osobnym paragrafie, wspólnym dla wielu terenów.
    const brakuje = [WYSOKOSC, INTENSYWNOSC].filter((r) => !glowne.some((p) => r.test(p)));
    if (znaleziono && brakuje.length)
      for (const p of paragrafy
        .filter(
          (x) =>
            !dotyczy(x) &&
            !oInnym(x) &&
            !/istniejąc/i.test(naglowek(x).slice(0, 400)) &&
            // Słowniczek objaśnia, czym jest wysokość, ale żadnej nie wyznacza.
            !SLOWNIK.test(naglowek(x).slice(0, 300)) &&
            !oWskazanym(x) &&
            !/emitor|ogrzewan|reklam|ogrodze|szyld/i.test(x.slice(0, 700)) &&
            brakuje.some((r) => r.test(x)),
        )
        .slice(0, 2))
        dodaj(skrocParagraf(tylkoTenTeren(p, dotyczy), 1200));
  }
  // Dach bywa opisany raz dla całego planu albo przez odesłanie: „kształtowanie dachów zgodnie z § 11 ust. 1 pkt 6–8”.
  if (znaleziono && !czesci.some((c) => KSZTALT_DACHU.test(jedenWiersz(c.tekst)))) {
    const numer = czesci.map((c) => /dach\p{L}*[^;]{0,60}?(?:§ ?(\d+[a-z]?))/iu.exec(c.tekst)?.[1]).find(Boolean);
    const oDachu = paragrafy
      .filter((p) => !oInnym(p) && !oWskazanym(p))
      .filter((p) => ![DACH_GDZIE_INDZIEJ, SLOWNIK].some((r) => r.test(naglowek(p).slice(0, 300))))
      .map((p) => bezPobocznych(p, (t) => KSZTALT_DACHU.test(jedenWiersz(t)) && !tylkoGdzieIndziej(t)))
      .filter((p) => KSZTALT_DACHU.test(jedenWiersz(p)));
    const p = oDachu.find((x) => numer && new RegExp(`^§ ?${numer}(?![\\d\\p{L}])`, 'u').test(x)) ?? oDachu[0];
    if (p) dodaj(p.length > 900 ? `${p.slice(0, 900).replace(/\n[^\n]*$/, '')}\n[…]` : p);
  }
  // Bez trafionego terenu nie zalewamy modelu treścią: wystarczą zasady ogólne i lista symboli.
  if (!znaleziono) limitCalosci = Math.min(maks, 2600);
  for (const p of paragrafy
    .filter((x) => WSKAZNIK_MIEJSC.test(cyframi(x)) && FUNKCJA.test(x) && !oInnym(x))
    .slice(0, 2))
    dodaj(parkowanie(symbol ? tylkoTenTeren(p, dotyczy) : p));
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
function bezPobocznych(
  p: string,
  wazny = (t: string): boolean =>
    LIMIT.test(cyframi(t)) ||
    WAZNE.test(t) ||
    /zakaz\p{L}*:? (?:się )?(?:\p{L}+ ){0,2}(?:zabudow|budyn|obiekt)/iu.test(t),
): string {
  const wezly: { n: number; tekst: string; nad: number[]; zostaje: boolean }[] = [];
  let stos: number[] = [];
  const wiersze = p.split('\n');
  for (const [nr, l] of wiersze.entries()) {
    const n = pietro(l, wiersze[nr - 1]);
    const ostatni = wezly.at(-1);
    if (n === 9 && ostatni) {
      ostatni.tekst += `\n${l}`;
      continue;
    }
    stos = stos.filter((i) => (wezly[i]?.n ?? 9) < n);
    // Początek zostaje zawsze, bo to on mówi, o którym terenie jest reszta.
    wezly.push({
      n,
      tekst: l,
      nad: [...stos],
      zostaje: n === 0 || !wezly.length || (wezly.length < 4 && /symbol/i.test(l)),
    });
    stos.push(wezly.length - 1);
  }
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
  const osobno = /^(§ ?\d+[a-z]?\.?)\n([\s\S]+)$/.exec(caly);
  if (osobno) return `${osobno[1]}\n${skrocParagraf(osobno[2] as string, limit - 8)}`;
  const p = bezPobocznych(caly);
  if (p.length <= limit) return p;
  const czesci = ustepy(p);
  const waga = (u: string, i: number) => (LIMIT.test(cyframi(u)) ? 0 : i === 0 ? 1 : WAZNE.test(u) ? 2 : 3);
  const wybrane = new Map<number, string>();
  let n = 0;
  for (const [i, u] of [...czesci.entries()].sort((x, y) => waga(x[1], x[0]) - waga(y[1], y[0]) || x[0] - y[0])) {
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
