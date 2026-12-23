import { extractText, getDocumentProxy } from 'unpdf';
import { BladZrodla } from './http.js';
import { odkoduj } from './ogc.js';
import { pobierzPubliczny } from './publiczny.js';

export interface Uchwala {
  url: string;
  tekst: string;
  strony?: number;
  /** Pliki, do których prowadzi strona, gdy sama nie zawiera treści uchwały. */
  pliki: { opis: string; url: string }[];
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
      .map((m) => ({ opis: bezZnacznikow(m[2] as string).slice(0, 120), url: odkoduj(m[1] as string) }))
      .filter(
        (p) =>
          /\.(pdf|docx?|rtf|zip)(\?|$)/i.test(p.url) ||
          /pobierz|załącznik|uchwał|akt\.pdf|getfile|download/i.test(`${p.opis} ${p.url}`),
      )
      .slice(0, 12)
      .flatMap((p) => {
        try {
          return [{ ...p, url: new URL(p.url, koncowy).href }];
        } catch {
          return [];
        }
      });
    return {
      url: koncowy,
      tekst: wyczysc(bezZnacznikow(html.replace(/<(script|style|nav|header|footer)[\s\S]*?<\/\1>/gi, ' '), '\n')),
      pliki,
    };
  }
  throw new BladZrodla('Uchwała', `nieobsługiwany format pliku (${typ || 'nieznany'})`, 415);
}

const bezZnacznikow = (s: string, blok = ' ') =>
  odkoduj(s.replace(/<(br|\/p|\/div|\/li|\/tr|\/h\d)[^>]*>/gi, blok).replace(/<[^>]+>/g, ' '))
    .replace(/[ \t]+/g, ' ')
    .trim();

function wyczysc(t: string): string {
  return (
    t
      .replace(/[\u00a0\u2009\u202f\u2007]/g, ' ')
      .replace(/\u00ad/g, '')
      // Nagłówki stron dzienników urzędowych i generatora aktów.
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

const WAZNE =
  /intensywnoś|wysokoś[ćc]i? (zabudowy|budynk)|biologicznie czynn|powierzchni(a|ę|i)? zabudowy|miejsc (parkingow|postojow|do parkowania)|stanowisk|lini[eaię] zabudowy|kondygnacj|geometri|kąt nachylenia|przeznaczeni/i;
const PARKING = /(miejsc[ae]?|stanowisk[oa]?) (parkingow|postojow|do parkowania)|wskaźnik\w* parkingow/i;

export interface WyciagUchwaly {
  tresc: string;
  /** Czy znaleziono paragraf o tym konkretnym terenie. */
  znaleziono: boolean;
  symbole: string[];
}

/** Z całej uchwały wybiera to, co potrzebne do obliczeń: ustalenia dla terenu i zasady parkowania. */
export function wyciagZUchwaly(tekst: string, symbol: string | undefined, maks = 6000): WyciagUchwaly {
  const paragrafy = tekst.split(/\n(?=\s*§ ?\d+[a-z]?\.?)/).map((p) => p.trim());
  const symbole = [
    ...new Set(
      tekst.match(
        /(?<![\p{L}\d.])\d{0,3}\.?(?:MW|MN|MU|MNU|MWU|UM|U|UP|ZP|MM)(?:[/-][A-Z]{1,3})?(?:\.?\d{1,3})?(?![\p{L}\d])/gu,
      ) ?? [],
    ),
  ]
    .filter((s) => s.length > 1)
    .slice(0, 40);
  const wynik: string[] = [];
  let dlugosc = 0;
  let limitCalosci = maks;
  const dodaj = (p: string, limit: number) => {
    const s = skrocParagraf(p, limit);
    if (dlugosc + s.length > limitCalosci || wynik.includes(s)) return;
    wynik.push(s);
    dlugosc += s.length;
  };
  let znaleziono = false;
  if (symbol) {
    const w = wzorSymbolu(symbol);
    const trafione = paragrafy.filter((p) => w.test(p));
    const glowne = trafione.filter((p) => w.test(p.slice(0, 500)) && WAZNE.test(p));
    znaleziono = glowne.length > 0;
    for (const p of (glowne.length ? glowne : trafione).slice(0, 4)) dodaj(p, glowne.length ? 4200 : 1200);
  }
  // Bez trafionego terenu nie zalewamy modelu treścią: wystarczą zasady ogólne i lista symboli.
  if (!znaleziono) limitCalosci = Math.min(maks, 2600);
  for (const p of paragrafy.filter((x) => PARKING.test(x) && /na (każd|1 |jed|100)|\d/.test(x)).slice(0, 3))
    dodaj(p, 1400);
  if (!symbol || !znaleziono) for (const p of paragrafy.filter((x) => WAZNE.test(x)).slice(0, 5)) dodaj(p, 1000);
  return { tresc: wynik.join('\n\n'), znaleziono, symbole };
}

/** Długi paragraf skracamy do zdań o parametrach zabudowy, zachowując początek. */
function skrocParagraf(p: string, limit: number): string {
  if (p.length <= limit) return p;
  const linie = p.split('\n');
  const wynik = linie.slice(0, 3);
  let n = wynik.join('\n').length;
  for (let i = 3; i < linie.length; i++) {
    const l = linie[i] as string;
    const obok = [linie[i - 1], l, linie[i + 1]].join(' ');
    if (!WAZNE.test(obok) && !PARKING.test(obok)) continue;
    if (n + l.length > limit) break;
    wynik.push(l);
    n += l.length + 1;
  }
  return `${wynik.join('\n')}\n[…]`;
}
