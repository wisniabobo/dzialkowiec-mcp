import { odkoduj } from './ogc.js';
import { plikiZip } from './zip.js';

/**
 * Uchwały w plikach innych niż PDF: urzędowy XML aktu prawnego (schemat EDAP, w nim powstaje większość uchwał
 * w kraju), dokument Worda i RTF. Wszystkie zamieniamy na zwykły tekst z numerami paragrafów, ustępów i punktów.
 */

const OTWARCIE: Record<string, (nr: string) => string> = {
  rozdzial: (n) => `\nRozdział ${n}\n`,
  oddzial: (n) => `\nOddział ${n}\n`,
  paragraf: (n) => `\n§ ${n}. `,
  ustep: (n) => `\n${n}. `,
  punkt: (n) => `\n${n}) `,
  litera: (n) => `\n${n}) `,
  tiret: () => '\n- ',
  wiersz: () => '\n',
  komorka: () => ' ',
  tytul: () => '\n',
  nl: () => '\n',
  nbsp: () => ' ',
  tab: () => ' ',
};
const ZAMKNIECIE = new Set(['wiersz', 'tytul', 'paragraf', 'rozdzial']);

export const toAktXml = (s: string): boolean =>
  /crd\.gov\.pl\/xml\/schematy\/edap/i.test(s.slice(0, 1500)) && /<paragraf\b/i.test(s);

export function tekstAktuXml(xml: string): string {
  const t = xml
    .replace(/<!--[\s\S]*?-->/g, '')
    // Kilka akapitów w jednej komórce to osobne wiersze: „- wysokość do 40 m”, „- od 3 do 11 kondygnacji”.
    .replace(/<\/akapit>\s*(?=<akapit\b)/g, '<nl/>')
    // Szerokości kolumn tabeli to liczby, które nic nie znaczą.
    .replace(/<kolumny-podzial>[\s\S]*?<\/kolumny-podzial>/g, '')
    .replace(/<(\/?)([\w-]+)([^>]*)>/g, (_, koniec: string, nazwa: string, atrybuty: string) => {
      if (koniec) return ZAMKNIECIE.has(nazwa) ? '\n' : '';
      return OTWARCIE[nazwa]?.(/\bnr="([^"]*)"/.exec(atrybuty)?.[1] ?? '') ?? '';
    });
  return odkoduj(t)
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Akapity dokumentu Worda. Numery nadawane automatycznie nie są w nim zapisane, więc ich nie ma. */
export const tekstWorda = (xml: string): string =>
  odkoduj(
    xml
      .replace(/<w:(?:tab|br)\b[^>]*>/g, ' ')
      .replace(/<\/w:p>|<\/w:tr>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{2,}/g, '\n')
    .trim();

export const toRtf = (d: Buffer): boolean => d.toString('latin1', 0, 6) === '{\\rtf1';

/** Grupy RTF, w których nie ma treści: kroje, style, obrazki, dane programu, nagłówki stron. */
const RTF_POMIN = new Set(
  'fonttbl colortbl stylesheet info pict header headerf headerl headerr footer footerf footerl footerr listtable listoverridetable rsidtbl generator themedata datastore latentstyles object objdata xmlnstbl mmathPr'.split(
    ' ',
  ),
);
const RTF_ZNAKI: Record<string, string> = {
  par: '\n',
  line: '\n',
  row: '\n',
  sect: '\n',
  page: '\n',
  cell: ' ',
  tab: ' ',
  emdash: '—',
  endash: '–',
  lquote: '‘',
  rquote: '’',
  ldblquote: '„',
  rdblquote: '”',
  bullet: '-',
};
/** Tekst z pliku RTF: tak publikują uchwały niektóre duże miasta. Numery list są w nim zapisane wprost. */
export function tekstRtf(d: Buffer): string {
  const s = d.toString('latin1');
  const strona = Number(/\\ansicpg(\d+)/.exec(s)?.[1] ?? 1250);
  const dekoder = new TextDecoder(strona === 1252 ? 'windows-1252' : 'windows-1250');
  let wynik = '';
  /** Dla każdej otwartej grupy: czy ją pomijamy i ile znaków zapasu stoi po `\\u`. */
  const grupy: { pomin: boolean; zapas: number }[] = [];
  let g = { pomin: false, zapas: 1 };
  let doPominiecia = 0;
  const pisz = (t: string) => {
    if (doPominiecia > 0) doPominiecia--;
    else if (!g.pomin) wynik += t;
  };
  for (let i = 0; i < s.length; i++) {
    const z = s[i] as string;
    if (z === '{') {
      grupy.push(g);
      g = { ...g };
      doPominiecia = 0;
    } else if (z === '}') {
      g = grupy.pop() ?? g;
      doPominiecia = 0;
    } else if (z === '\\') {
      const n = s[i + 1] ?? '';
      if (n === "'") {
        pisz(dekoder.decode(Uint8Array.of(Number.parseInt(s.slice(i + 2, i + 4), 16) || 32)));
        i += 3;
      } else if (/[a-z]/i.test(n)) {
        let k = i + 1;
        while (/[a-z]/i.test(s[k] ?? '')) k++;
        const slowo = s.slice(i + 1, k);
        let l = k;
        if (s[l] === '-') l++;
        while (/\d/.test(s[l] ?? '')) l++;
        const liczba = l > k ? Number(s.slice(k, l)) : undefined;
        // Spacja po słowie kluczowym należy do niego, a nie do tekstu.
        i = s[l] === ' ' ? l : l - 1;
        if (slowo === 'u' && liczba !== undefined) {
          pisz(String.fromCharCode(liczba < 0 ? liczba + 65_536 : liczba));
          doPominiecia = g.zapas;
        } else if (slowo === 'uc') g.zapas = liczba ?? 1;
        else if (slowo === 'bin') i += Math.max(0, liczba ?? 0);
        else if (RTF_POMIN.has(slowo)) g.pomin = true;
        else if (RTF_ZNAKI[slowo] !== undefined) pisz(RTF_ZNAKI[slowo] as string);
      } else {
        if (n === '*') g.pomin = true;
        else if (n === '~') pisz(' ');
        else if (n === '_') pisz('-');
        else if (n === '\\' || n === '{' || n === '}') pisz(n);
        else if (n === '\n' || n === '\r') pisz('\n');
        i++;
      }
    } else if (z !== '\n' && z !== '\r') pisz(z);
  }
  return wynik
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/** Co z archiwum czytać: gotowy tekst aktu albo plik PDF, który najpewniej jest uchwałą, a nie rysunkiem. */
export function zArchiwum(dane: Buffer): { tekst: string } | { pdf: Buffer; nazwa: string } | null {
  const pliki = plikiZip(dane);
  const word = pliki.find((p) => p.nazwa === 'word/document.xml');
  if (word) return { tekst: tekstWorda(word.czytaj().toString('utf8')) };
  for (const p of pliki.filter((x) => /(?:^|\/)[^/]*akt[^/]*\.xml$|uchwal[^/]*\.xml$/i.test(x.nazwa))) {
    const s = p.czytaj().toString('utf8');
    if (toAktXml(s)) return { tekst: tekstAktuXml(s) };
  }
  const ocena = (n: string) =>
    (/akt\.pdf$|uchwa|tre[sś][cć]|tekst/i.test(n) ? 2 : 0) -
    (/za[lł][aą]?cz|rysun|uzasad|prognoz|mapa/i.test(n) ? 3 : 0);
  const [pdf] = pliki.filter((p) => /\.pdf$/i.test(p.nazwa)).sort((a, b) => ocena(b.nazwa) - ocena(a.nazwa));
  return pdf ? { pdf: pdf.czytaj(), nazwa: pdf.nazwa } : null;
}
