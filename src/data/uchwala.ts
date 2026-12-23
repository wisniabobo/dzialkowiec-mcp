import { extractText, getDocumentProxy } from 'unpdf';
import { BladZrodla, sprobuj } from './http.js';
import { odkoduj } from './ogc.js';
import { pobierzPubliczny } from './publiczny.js';

export interface Uchwala {
  url: string;
  tekst: string;
  strony?: number;
  /** Pliki, do których prowadzi strona, gdy sama nie zawiera treści uchwały. */
  pliki: { opis: string; url: string }[];
}

const MAKS_POBRAN = 8;

/**
 * Link z rejestru zwykle prowadzi na stronę urzędu, a uchwała leży dwie podstrony dalej. Idziemy za
 * najbardziej obiecującymi odnośnikami, aż trafi się zapis o wskazanym terenie.
 */
export async function znajdzZapisy(
  url: string,
  symbol?: string,
  pobierz: (url: string) => Promise<Uchwala> = wczytajUchwale,
): Promise<{ u: Uchwala; w: WyciagUchwaly; zmiany: Uchwala['pliki'] }> {
  const start = await pobierz(url);
  let naj = { u: start, w: wyciagZUchwaly(start.tekst, symbol) };
  const kolejka = start.pliki.map((p) => ({ ...p, ocena: ocenaOdnosnika(p), glebokosc: 1 }));
  const byly = new Set([url, start.url]);
  for (let i = 0; i < MAKS_POBRAN && !naj.w.znaleziono; i++) {
    kolejka.sort((a, b) => b.ocena - a.ocena);
    const k = kolejka.shift();
    if (!k) break;
    if (byly.has(k.url)) continue;
    byly.add(k.url);
    const r = await sprobuj(pobierz(k.url));
    if (!r.ok) continue;
    const w = wyciagZUchwaly(r.dane.tekst, symbol);
    if (w.znaleziono || w.tresc.length > naj.w.tresc.length) naj = { u: { ...r.dane, pliki: start.pliki }, w };
    // Podstrona z załącznikiem jest tak samo obiecująca, jak odnośnik, który do niej prowadził.
    if (k.glebokosc < 3)
      kolejka.push(
        ...r.dane.pliki.map((p) => ({ ...p, ocena: k.ocena + ocenaOdnosnika(p), glebokosc: k.glebokosc + 1 })),
      );
  }
  const zmiany = kolejka.filter((k) => /zmian/i.test(k.opis) && k.ocena >= 5 && !byly.has(k.url));
  return { ...naj, zmiany: zmiany.map(({ opis, url: adres }) => ({ opis, url: adres })) };
}

export async function wczytajUchwale(url: string): Promise<Uchwala> {
  const { dane, typ, url: koncowy } = await pobierzPubliczny(url);
  if (dane.toString('latin1', 0, 5) === '%PDF-') {
    const pdf = await getDocumentProxy(new Uint8Array(dane));
    const { text, totalPages } = await extractText(pdf, { mergePages: false });
    const tekst = text.join('\n');
    if (tekst.replace(/\s/g, '').length < 60 * Math.min(totalPages, 5))
      throw new BladZrodla(
        'Uchwała',
        `plik ma ${totalPages} str., ale to skan bez warstwy tekstowej. Otwórz go i podaj parametry ręcznie`,
        422,
      );
    return { url: koncowy, tekst: wyczysc(tekst), strony: totalPages, pliki: [] };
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
  const s = symbol.replace(/\s/g, '').match(/^(\d*)\.?(\D*?)\.?(\d*)$/);
  const nr = Number(s?.[1] || s?.[3]);
  const rodzaj = s?.[2];
  if (!rodzaj || !nr) return false;
  const r = rodzaj.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
  const doo = ' ?(?:[-–—]|do) ?';
  const zakresy = s?.[1]
    ? new RegExp(`(?<!\\d)(\\d+)[. ]*(?:${r})?${doo}(\\d+)[. ]*${r}(?![\\p{L}\\d])`, 'gu')
    : new RegExp(`(?<![\\p{L}])${r}[. ]*(\\d+)${doo}(?:${r})?[. ]*(\\d+)`, 'gu');
  return [...t.replace(/\s+/g, ' ').matchAll(zakresy)].some((m) => Number(m[1]) <= nr && nr <= Number(m[2]));
}

/** Zapis z liczbą, który da się wpisać do obliczeń. „Niska intensywność” w nazwie terenu nim nie jest. */
const LIMIT =
  /(wskaźnik\w* intensywności|intensywnoś\w+ zabudowy)[^§]{0,120}?\d|(wysokoś\w+|biologicznie czynn|powierzchni\w* zabudowy|kondygnacj)[^§]{0,200}?\d+([.,]\d+)?\s*(%|m\b|m²|m2|kondygn)/i;
const WYSOKOSC = /wysokoś[^§]{0,200}?\d+([.,]\d+)?\s*m\b/i;
const INTENSYWNOSC = /intensywnoś\w* zabudowy[^§]{0,160}?\d|powierzchni\w* zabudowy[^§]{0,200}?\d+\s*%/i;
const WAZNE =
  /intensywnoś|wysokoś[ćc]i? (zabudowy|budynk)|biologicznie czynn|powierzchni(a|ę|i)? zabudowy|miejsc (parkingow|postojow|do parkowania)|stanowisk|lini[eaię] zabudowy|kondygnacj|geometri|kąt nachylenia|przeznaczeni/i;
/** Wskaźnik miejsc postojowych: „1,2 miejsca na 1 mieszkanie”, „30 miejsc na 1000 m²”, „1 m.p. na 1 mieszkanie”. */
const WSKAZNIK_MIEJSC =
  /\d[^§;]{0,60}?(miejsc|stanowisk|m\. ?p\.)[^§;]{0,60}?\bna\s+(każd|jed|1 |\d+)|(miejsc|stanowisk)[^§;]{0,80}?\d[^§;]{0,30}?\bna\s+(każd|jed|1 |\d+)/i;
/** Funkcje, o które chodzi przy koncepcji; żłobki i cmentarze pomijamy. */
const FUNKCJA = /mieszkan|jednorodzinn|wielorodzinn|biur|handl|sprzedaż|usług|magazyn|produkc/i;

/** Punkty wyliczenia: „1)”, „a)”, a wyżej ustęp „1.” i paragraf. Im niższy numer, tym wyższy poziom. */
const poziom = (l: string): number =>
  /^\s*§/.test(l)
    ? 0
    : /^\s*\d+[a-z]?\.\s/.test(l)
      ? 1
      : /^\s*\d+[a-z]?\)/.test(l)
        ? 2
        : /^\s*[a-ząćęłńóśźż]{1,2}\)/.test(l)
          ? 3
          : 9;

const NAZWANY_TEREN =
  /([Tt]eren|[Oo]bszar)\w*:?\s+(o?znaczon\w+\s+)?(na rysunku planu\s+)?(symbol\w*:?\s+)?(od\s+)?(\d{1,3}[.\s]?)?[A-ZŁŚŻ]{1,5}[a-z]{0,2}[./\d\s,-]/;
/** „16 m, z wyjątkiem terenu MW.3”: nazwany jest inny teren, ale zasada dotyczy właśnie pozostałych. */
const WYJATEK = /wyjątkiem|wyłączeniem|oprócz|poza |pozostał|nie dotyczy|niż /i;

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
        pomijany = NAZWANY_TEREN.test(punkt) && !WYJATEK.test(punkt) && !dotyczy(punkt) ? n : 9;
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
}

/** Z całej uchwały wybiera to, co potrzebne do obliczeń: ustalenia dla terenu i zasady parkowania. */
export function wyciagZUchwaly(tekst: string, symbol: string | undefined, maks = 6000): WyciagUchwaly {
  // Strona urzędu bez ani jednego paragrafu to tylko menu i odnośniki.
  if (!/§ ?\d/.test(tekst)) return { tresc: '', znaleziono: false, symbole: [] };
  const paragrafy = tekst.split(/\n(?=\s*§ ?\d+[a-z]?\.?)/).map((p) => p.trim());
  const symbole = [
    ...new Set(
      tekst.match(
        /(?<![\p{L}\d.])\d{0,3}\.?(?:MW|MN|MU|MNU|MWU|UM|U|UP|ZP|MM)[a-z]?(?:[/-][A-Z]{1,3}[a-z]?)?(?:\.?\d{1,3})?(?![\p{L}\d])/gu,
      ) ?? [],
    ),
  ]
    .filter((s) => s.length > 1)
    .slice(0, 40);
  const wynik: string[] = [];
  let dlugosc = 0;
  let limitCalosci = maks;
  const dodaj = (s: string) => {
    if (!s || dlugosc + s.length > limitCalosci || wynik.includes(s)) return;
    wynik.push(s);
    dlugosc += s.length;
  };
  let znaleziono = false;
  if (symbol) {
    const w = wzorSymbolu(symbol);
    const dotyczy = (p: string) => w.test(p) || wZakresie(p, symbol);
    const trafione = paragrafy.filter(dotyczy).map((p) => tylkoTenTeren(p, dotyczy));
    const glowne = trafione.filter(
      (p) =>
        LIMIT.test(p) &&
        (dotyczy(p.slice(0, 500)) || p.split('\n').some((l) => dotyczy(l) && /[:–-]\s*\d+([.,]\d+)?/.test(l))),
    );
    znaleziono = glowne.length > 0;
    for (const p of (glowne.length ? glowne : trafione).slice(0, 4))
      dodaj(skrocParagraf(p, glowne.length ? 4200 : 900));
    // Starsze plany podają wysokość albo intensywność w osobnym paragrafie, wspólnym dla wielu terenów.
    const brakuje = [WYSOKOSC, INTENSYWNOSC].filter((r) => !glowne.some((p) => r.test(p)));
    if (znaleziono && brakuje.length)
      for (const p of paragrafy
        .filter((x) => !dotyczy(x) && !NAZWANY_TEREN.test(x.slice(0, 260)) && brakuje.some((r) => r.test(x)))
        .slice(0, 2))
        dodaj(skrocParagraf(p, 1200));
  }
  // Bez trafionego terenu nie zalewamy modelu treścią: wystarczą zasady ogólne i lista symboli.
  if (!znaleziono) limitCalosci = Math.min(maks, 2600);
  for (const p of paragrafy.filter((x) => WSKAZNIK_MIEJSC.test(x) && FUNKCJA.test(x)).slice(0, 2)) dodaj(parkowanie(p));
  if (!symbol || !znaleziono)
    for (const p of paragrafy.filter((x) => LIMIT.test(x)).slice(0, 4)) dodaj(skrocParagraf(p, 900));
  return { tresc: wynik.join('\n\n'), znaleziono, symbole };
}

/**
 * Długi paragraf skracamy całymi ustępami. Pierwszeństwo mają te z limitami, dopiero potem reszta o zabudowie;
 * kolejność w wyniku zostaje taka jak w uchwale.
 */
function skrocParagraf(p: string, limit: number): string {
  if (p.length <= limit) return p;
  const ustepy = p.split(/\n(?=\s*\d+[a-z]?\.\s)/);
  const waga = (u: string, i: number) => (LIMIT.test(u) ? 0 : i === 0 ? 1 : WAZNE.test(u) ? 2 : 3);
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
  // Gdy początek paragrafu się nie zmieścił, zostaje chociaż jego numer.
  const numer = wybrane.has(0) ? '' : `${p.match(/^\s*§ ?\d+[a-z]?\.?/)?.[0] ?? ''} […]\n`;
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
