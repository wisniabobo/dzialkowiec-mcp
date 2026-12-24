import type { Zabudowa } from '../engine/typy.js';
import type { Punkt } from './limity.js';
import { MIESZKANIA, trafnosc, USLUGI, zNadrzednego } from './trafnosc.js';
import { pl } from './uchwala.js';

/**
 * Zasady kształtowania zabudowy, które w uchwałach stoją obok wskaźników: dach, poddasze, okap, liczba domów na
 * działce, szerokość elewacji. Każda trafia do wyniku razem ze zdaniem, z którego pochodzi.
 */
export type OdczytanaZasada =
  | { pole: 'dach'; wartosc: 'plaski' | 'stromy' | 'dowolny'; kat?: [number, number]; cytat: string }
  /**
   * „2 kondygnacje, w tym poddasze” albo „2 kondygnacje + poddasze”. `razem` to numer kondygnacji w poddaszu, gdy
   * uchwała go podaje: „dopuszcza się III kondygnację w poddaszu”.
   */
  | { pole: 'poddasze'; wartosc: 'w liczbie' | 'dodatkowe'; razem?: number; cytat: string }
  | {
      /** `kalenica`: osobna, większa wysokość dla dachu stromego, gdy plan dopuszcza też płaski. */
      pole: 'okap' | 'kalenica' | 'front' | 'elewacja' | 'minIntensywnosc' | 'minWysokosc' | 'minKondygnacje';
      wartosc: number;
      cytat: string;
    }
  | { pole: 'jedenDom' | 'bezPodziemia'; wartosc: true; cytat: string };

/** Zasady dla tych obiektów nie dotyczą budynku, który liczymy. */
const OBCE = pl(
  /garaż|gospodarcz|pomocnicz|towarzysz|uzupełniając|(?<!\w)wiat(?:[aęy]|ami|ach)?(?!\w)|lukarn|altan|śmietnik|parking|infrastruktur|stacj\w+ transform|zagrodow|inwentar|rekreac/i,
);
const ISTNIEJACE = pl(/istniejąc|przebudow|rozbudow|nadbudow|adaptacj|zachowani|odtworz|remont/i);
/** Dalej w zdaniu są wyjątki: „z dopuszczeniem dachów płaskich nad parterową częścią”. */
const WYJATKI = pl(
  /,?\s*(?:z dopuszczeniem|z możliwością|z wyjątkiem|za wyjątkiem|z wyłączeniem|oprócz|przy czym|z zastrzeżeniem|nie dotyczy|\(nie dotyczy|dla pozostał)/i,
);

const jedenWiersz = (s: string) =>
  s
    .replace(/\s+/g, ' ')
    .replace(/^\s*(?:[-–•]|\S{1,4}[).])\s*/, '')
    // Wykreskowane miejsce po skreślonym punkcie: „jeden budynek,––––––––––”.
    .replace(/[–—-]{4,}/g, '')
    .trim();
const cytuj = (s: string) => jedenWiersz(s).slice(0, 260);

interface Zdanie {
  /** Zdanie razem z punktem nadrzędnym, gdy samo nie mówi, czego dotyczy. */
  tekst: string;
  nad: string;
  /** Punkty nadrzędne od najbliższego. To, o czym mówi bliższy, jest ważniejsze. */
  wyzej: string[];
  cytat: string;
  oTerenie: boolean;
}
const zdania = (lista: Punkt[]): Zdanie[] =>
  lista.flatMap((p) => {
    const wyzej = p.nad.filter((n) => n.length < 260).slice(0, 3);
    const nad = wyzej.slice(0, 2).reverse().join(' ');
    return (
      p.tekst
        // Czasem całe wyliczenie stoi w jednym wierszu: „a. wysokość do 10 m; b. dachy dwuspadowe”.
        .split(
          /(?<=[.;])\s+(?=\p{Lu}\p{Ll}|(?:[a-z]|\d{1,2})[.)]\s)|;\s+(?=dach|geometri|kształt|kąt|dla\s|dopuszcza)/u,
        )
        .map((t, i, czesci) => ({
          tekst: jedenWiersz(t),
          nad,
          // „Dla garaży dachy dwuspadowe; dopuszcza się także płaskie”: druga część mówi dalej o garażach.
          wyzej: i > 0 && /^\s*dopuszcza/i.test(t) ? [czesci[i - 1] as string, ...wyzej] : wyzej,
          cytat: cytuj(p.zrodlo ?? p.tekst),
          oTerenie: !!p.oTerenie,
        }))
    );
  });

/** „Garażu zblokowanego z budynkiem mieszkalnym”: zdanie jest o tym, co wymienia najpierw. */
const oObcym = (t: string): boolean => {
  const o = t.search(OBCE);
  const nasze = [MIESZKANIA, USLUGI].map((r) => t.search(r)).filter((i) => i >= 0);
  return o >= 0 && !nasze.some((i) => i < o);
};
/** Czy zdanie mówi o budynku tej zabudowy: ani o garażu, ani o cudzej funkcji. */
const oCzymWyzej = (wyzej: string[], z: Zabudowa): number =>
  wyzej.map((n) => (oObcym(n) ? 0 : zNadrzednego(n, z))).find((x) => x !== 1) ?? 1;
const oBudynku = (t: string, { nad, wyzej }: Zdanie, z: Zabudowa): boolean => {
  const glowne = t.split(WYJATKI)[0] ?? t;
  if (oObcym(glowne)) return false;
  if (oObcym(nad) && !MIESZKANIA.test(glowne)) return false;
  return trafnosc(glowne, z) > 0 && (oCzymWyzej(wyzej, z) > 0 || trafnosc(glowne, z) > 1);
};

const STOPIEN = '\\s*(?:°|º|˚|⁰|o(?![\\p{L}])|st\\.|stopni\\w*)';
const LICZBA = '(\\d{1,2})(?:[.,]\\d)?';
const ZAKRES = new RegExp(`${LICZBA}(?:${STOPIEN})?\\s*(?:-|–|—|÷|do|a|i)\\s*${LICZBA}${STOPIEN}`, 'iu');
const DO = new RegExp(
  `(?:\\bdo|nie (?:może być )?(?:większ|wyższ)\\p{L}+ (?:niż|od)|nie (?:może )?przekracza\\p{L}*|maks\\p{L}*\\.?|max\\.?)\\s*${LICZBA}${STOPIEN}`,
  'iu',
);
const OD = new RegExp(
  `(?:\\bod|min\\p{L}*\\.?|co najmniej|nie (?:może być )?mniejsz\\p{L}+ niż|powyżej)\\s*${LICZBA}${STOPIEN}`,
  'iu',
);
const ROWNO = new RegExp(
  `(?:kąt\\p{L}*|nachyleni\\p{L}*|pochyleni\\p{L}*|spad\\p{L}*)[^\\d]{0,40}?${LICZBA}${STOPIEN}`,
  'iu',
);
const PROCENT = /(?:spad|nachyl)\p{L}*[^\d]{0,30}?(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?\s*%/iu;

/** Kąt nachylenia połaci w stopniach: „od 30° do 45°”, „20–45o”, „350 do 450” (stopnie zgubione w pliku). */
export function katDachu(tekst: string): [number, number] | undefined {
  // „350 do 450” to 35° i 45°: kółko stopnia zamieniło się w pliku na zero.
  const t = /kąt|chyl|spad|połac/i.test(tekst)
    ? tekst.replace(/(?<![\d.,])([1-6]\d)0(?![\d.,]\d|\d|\s*(?:m|cm|%))/g, '$1°')
    : tekst;
  const n = (s: string | undefined) => Number(s);
  const dobry = (a: number, b: number): [number, number] | undefined => (a <= b && b <= 75 ? [a, b] : undefined);
  const z = ZAKRES.exec(t);
  if (z) return dobry(n(z[1]), n(z[2]));
  const [g, d] = [DO.exec(t), OD.exec(t)];
  if (g && d) return dobry(n(d[1]), n(g[1]));
  if (g) return dobry(0, n(g[1]));
  if (d) return dobry(n(d[1]), Math.max(45, n(d[1])));
  const r = ROWNO.exec(t);
  if (r) return dobry(n(r[1]), n(r[1]));
  const p = PROCENT.exec(t);
  const kat = (v: number) => Math.round((Math.atan(v / 100) * 180) / Math.PI);
  return p ? dobry(p[2] ? kat(n(p[1])) : 0, kat(n(p[2] ?? p[1]))) : undefined;
}

/**
 * „Dachy dwuspadowe z dopuszczeniem dachu płaskiego”, „…, dopuszcza się także realizację dachów płaskich”: to druga
 * możliwość dla budynku. „Z dopuszczeniem dachów płaskich nad tarasem” albo „dla garaży” to tylko wyjątek.
 */
const TAKZE_PLASKI = pl(
  /(?:dopuszcza się|z (?:dopuszczeniem|możliwością)) (?:także |również |też )?(?:\w+ ){0,2}?dach\w* płask\w*(?!\w)/i,
);
const TYLKO_NAD = pl(
  /^\s*(?:nad|dla|na|w|stanowi\w*)[\s:]|(?:(?<!\w)nad(?!\w)|części|taras|parter|łączni|wejści|gan[ek]|wykusz)/i,
);
function takzePlaski(t: string): boolean {
  const m = TAKZE_PLASKI.exec(t);
  if (!m) return false;
  const dalej =
    t
      .slice(m.index + m[0].length)
      .split(/[;,]/)[0]
      ?.slice(0, 140) ?? '';
  return !OBCE.test(`${m[0]} ${dalej}`) && !TYLKO_NAD.test(dalej);
}
/** „Dla budynków położonych w sąsiedztwie dachów płaskich”: zależy od sąsiadów, więc nie jest zasadą. */
const ZALEZY = pl(/w sąsiedztwie|nawiązując|w przypadku (?:gdy|jeśli|kontynuacji)|jeżeli|w uzasadnionych/i);
const DACH = pl(/dach|połaci/i);
const PLASKI = pl(/płask|stropodach|bezspadow|dach\w* zielon|zielon\w+ dach/i);
const STROMY = pl(/strom\w|spadow|spadzist|(?:dwu|cztero|wielo)połaciow|symetryczn|kopert|mansard|naczółk|namiotow/i);
/** „Wszystkie formy dachów krytych blachą w kolorze szarym”, „każdego rodzaju dachu”: obok koloru jest tu też zasada. */
const DOWOLNA_FORMA = pl(
  /(?:wszystkie|wszelkie|dowoln\w+|każd\w+) (?:form|rodzaj|konstrukcj|geometri|kształt)\w*(?:\s+\w+){0,3}?\s+dach/i,
);
const DOWOLNY = pl(/dowoln|indywidualn|nie (?:ustala|określa|narzuca|wprowadza) się/i);
const dowolny = (t: string): boolean => DOWOLNY.test(t) || DOWOLNA_FORMA.test(t);
/** Do tylu stopni dach uznajemy za płaski: tyle ma zwykły stropodach. */
const PLASKO = 15;

function dach(lista: Zdanie[], z: Zabudowa): OdczytanaZasada | undefined {
  type Glos = {
    plaski: boolean;
    stromy: boolean;
    kat?: [number, number];
    cytat: string;
    oTerenie: boolean;
    /** „Dopuszcza się dachy jednospadowe do 25°” dodaje możliwość, a nie zawęża głównej zasady. */
    dodatek: boolean;
  };
  const glosy: Glos[] = [];
  for (const zdanie of lista) {
    const { tekst, nad, cytat, oTerenie } = zdanie;
    const oDachu = DACH.test(tekst);
    if (!oDachu && !(DACH.test(nad) && /kąt|chyl|spad|płask|strom/i.test(tekst))) continue;
    if (!oBudynku(tekst, zdanie, z)) continue;
    // „Dach płaski – dach o nachyleniu do 10°” objaśnia pojęcie.
    if (/dach\S* (?:płask|nisk|wysok|strom)\S*\s*[–-]\s*(?:należy|to |dach\S* o )/i.test(tekst)) continue;
    // Samo „dopuszcza się dachy płaskie” jest zasadą, a „z dopuszczeniem dachów płaskich nad tarasem” wyjątkiem.
    const t = tekst.split(WYJATKI)[0] ?? tekst;
    if (ISTNIEJACE.test(t) || ZALEZY.test(t)) continue;
    const kat = katDachu(t) ?? (/zastrzeżeniem,? że kąt/i.test(tekst) ? katDachu(tekst) : undefined);
    // Kolor dachu, panele na nim i zieleń do bilansu nie mówią, jaki dach ma być.
    if (!kat && !DOWOLNA_FORMA.test(t) && /biologicznie|retencj|panel|kolektor|anten|maszt|kolor|odcie|barw/i.test(t))
      continue;
    // „Dla dachów płaskich 8 m” to limit wysokości, a nie nakaz dachu.
    if (!kat && /wysokoś|\d\s*m(?![\p{L}²2])/iu.test(`${t} ${nad.slice(-60)}`)) continue;
    const plaski = PLASKI.test(t) || takzePlaski(tekst) || dowolny(t) || (!!kat && !STROMY.test(t) && kat[0] === 0);
    const stromy = STROMY.test(t) || dowolny(t) || (!!kat && kat[1] > PLASKO);
    if (!plaski && !stromy) continue;
    if (/^(?:dopuszcza|dopuszczeni)/i.test(t) && /(?:nad |części|taras|parterow|łączni|wejści)/i.test(t)) continue;
    glosy.push({ plaski, stromy, kat, cytat, oTerenie, dodatek: /^dopuszcza/i.test(t) });
  }
  // Zapis z paragrafu o terenie jest ważniejszy od zasad wspólnych dla całego planu.
  const wlasne = glosy.filter((g) => g.oTerenie);
  const wazne = wlasne.length ? wlasne : glosy;
  const [pierwszy] = wazne;
  if (!pierwszy) return undefined;
  const plaski = wazne.some((g) => g.plaski);
  const stromy = wazne.some((g) => g.stromy);
  const zKatami = wazne.filter((g) => g.kat && g.kat[1] > PLASKO);
  const glowne = zKatami.filter((g) => !g.dodatek);
  // „Dachy dwuspadowe o kącie do 15°”: spadek mały, ale to nadal nakaz dachu ze spadkiem, a nie zgoda na 30–45°.
  const niskie = wazne.filter((g) => g.kat && !g.plaski);
  const katy = (glowne.length ? glowne : zKatami.length ? zKatami : niskie).map((g) => g.kat as [number, number]);
  const kat: [number, number] | undefined = katy.length
    ? [Math.max(...katy.map((k) => k[0])), Math.min(...katy.map((k) => k[1]))]
    : undefined;
  const zKatem = glowne[0] ?? zKatami[0] ?? pierwszy;
  return {
    pole: 'dach',
    wartosc: plaski && stromy ? 'dowolny' : plaski ? 'plaski' : 'stromy',
    ...(stromy && kat && kat[0] <= kat[1] ? { kat } : {}),
    cytat: (stromy && !plaski ? zKatem : pierwszy).cytat,
  };
}

const PORZADKOWE: [RegExp, number][] = [
  [/^(?:drug|II$|2$)/i, 2],
  [/^(?:trzeci|III$|3$)/i, 3],
  [/^(?:czwart|IV$|4$)/i, 4],
  [/^(?:piąt|V$|5$)/i, 5],
];
/** „Trzecia kondygnacja wyłącznie jako poddasze użytkowe”, „(druga w stromym dachu)”, „III kondygnacji w formie poddasza”. */
const NUMER_W_DACHU = pl(
  /(?<!\w)(?<![.,])(ostatni|najwyższ|drug|trzeci|czwart|piąt|III|II|IV|V|[2-5])\w*(?:\s+(?:kondygnacj|nadziemn|naziemn)\w*){0,2}\s*,?\s*(?:[^\s.;,]+\s+){0,3}?(?:jako|w(?!\s+przypadku)|stanowi\w*)\s+(?:\w+\s+){0,3}?(?:poddasz|dach)/i,
);
const W_TYM = pl(/w tym,?\s+(?:\w+\s+){0,5}?(?:w\s+)?poddasz/i);
/** „Parter i poddasze”, „2 kondygnacje naziemne+poddasze użytkowe”; liczba przed słowem mówi, ile jest pełnych. */
const DODATKOWE = pl(
  /(?:(\d|jedn|dw|trz)\w*\s+)?(?:kondygnac\w*|parter\w*|piętr\w*)(?:\s+(?:nadziemn|naziemn)\w*)?(?:\s+\w+)?\s*(?:\+\s*|(?:plus|oraz|i|z)\s+)(?:\w+\s+)?poddasz/i,
);
const ILE_PELNYCH: Record<string, number> = { jedn: 1, dw: 2, trz: 3 };
/** „W tym ewentualne poddasze”, „liczone wraz z poddaszem”: poddasze wlicza się do kondygnacji, ale nie jest nakazane. */
const NIEKONIECZNIE = pl(
  /ewentualn|liczon\w+|licząc|wlicz|z możliwością|lub poddasz|może być|dopuszcza się (?:wykorzyst|użytk)/i,
);

function poddasze(lista: Zdanie[], z: Zabudowa): OdczytanaZasada | undefined {
  for (const { tekst, nad, cytat } of lista) {
    if (!/poddasz|w (?:strom\S+ )?dachu/i.test(tekst) || !/kondygnac|parter|piętr/i.test(`${nad} ${tekst}`)) continue;
    // Tu wyjątek po „w tym” jest właśnie tym, czego szukamy, więc zdania nie skracamy.
    if (oObcym(tekst) || (oObcym(nad) && !MIESZKANIA.test(tekst))) continue;
    if (!trafnosc(tekst, z) || NIEKONIECZNIE.test(tekst) || ISTNIEJACE.test(tekst)) continue;
    const numer = NUMER_W_DACHU.exec(tekst)?.[1];
    if (numer) {
      const razem = PORZADKOWE.find(([r]) => r.test(numer))?.[1];
      return { pole: 'poddasze', wartosc: 'w liczbie', ...(razem ? { razem } : {}), cytat };
    }
    if (W_TYM.test(tekst)) return { pole: 'poddasze', wartosc: 'w liczbie', cytat };
    const d = DODATKOWE.exec(tekst);
    if (!d) continue;
    const pelne = d[1] && (ILE_PELNYCH[d[1].toLowerCase()] ?? Number(d[1]));
    return { pole: 'poddasze', wartosc: 'dodatkowe', ...(pelne ? { razem: pelne + 1 } : {}), cytat };
  }
  return undefined;
}

/** Metry przy szukanych słowach; `kierunek` mówi, czy szukamy wartości najmniejszej, czy największej. */
function metry(
  lista: Zdanie[],
  termin: RegExp,
  zakres: [number, number],
  kierunek: 'gora' | 'dol',
  z: Zabudowa,
  cudzy: (t: string) => boolean,
): { v: number; cytat: string } | undefined {
  const znalezione: { v: number; waga: number; cytat: string }[] = [];
  for (const { tekst, nad, wyzej, cytat, oTerenie } of lista) {
    const m = termin.exec(tekst);
    const zNad = !m && termin.test(nad) && /:\s*$/.test(nad);
    if (!m && !zNad) continue;
    const t = m ? tekst.slice(m.index) : tekst;
    if (
      OBCE.test(m ? tekst.slice(0, m.index).slice(-80) : '') ||
      /drog|ulic|dojazd|dojści|pas\w* zieleni/i.test(t.slice(0, 40))
    )
      continue;
    // Każda liczba z tym, co stoi obok niej: „wolnostojącej – 20 m, bliźniaczej – 12 m”.
    for (const k of t.matchAll(/(\d{1,3}(?:[.,]\d{1,2})?)\s*(?:m(?![\p{L}²2])|metr)/giu)) {
      const v = Number((k[1] as string).replace(',', '.'));
      if (v < zakres[0] || v > zakres[1]) continue;
      const przed =
        t
          .slice(0, k.index)
          .split(/[;]|\d\s*m(?!\p{L})/u)
          .at(-1) ?? '';
      // Liczba z innej kolumny tabeli: „szerokość elewacji frontowej min max 1MN2 30% 50% 10 m”.
      if (/%|terenu przeznacz/i.test(przed)) continue;
      const min = /(?:min\S*|co najmniej|nie mniejsz\S* niż|nie mniej niż|\bod)\s*[^\d]{0,30}$/iu.test(przed);
      const maks =
        /(?:maks\S*|max\S*|do|nie większ\S* niż|nie więcej niż|nie przekracza\S*|najwyżej)\s*[^\d]{0,30}$/iu.test(
          przed,
        );
      if (kierunek === 'gora' ? min && !maks : maks && !min) continue;
      const po = t.slice((k.index ?? 0) + k[0].length).split(/[,;]|\d/)[0] ?? '';
      // „Do 16 m dla budynków na terenach oznaczonych symbolem 1.MW, na pozostałym terenie nie określa się”.
      if (cudzy(`${przed} ${t.slice((k.index ?? 0) + k[0].length).split(/;|,\s|\d\s*m(?!\p{L})/u)[0] ?? ''}`)) continue;
      const tu = [`${przed} ${po}`, tekst].map((x) => trafnosc(x, z)).find((x) => x !== 1);
      const oCzym = tu ?? oCzymWyzej(wyzej, z);
      if (!oCzym || (OBCE.test(`${przed} ${po}`) && !MIESZKANIA.test(`${przed} ${po}`))) continue;
      znalezione.push({ v, waga: oCzym * 2 + Number(oTerenie), cytat });
    }
  }
  const naj = Math.max(0, ...znalezione.map((x) => x.waga));
  const rowne = znalezione.filter((x) => x.waga === naj).sort((a, b) => (kierunek === 'gora' ? a.v - b.v : b.v - a.v));
  return rowne[0];
}

const JEDEN_DOM = pl(
  /(?:jeden|jednego|1|nie więcej niż jed\w+|tylko jed\w+)\s+(?:wolno\w* ?stojąc\w+ )?(?:budyn\w+ (?:mieszkaln|jednorodzinn)|dom\w* (?:mieszkaln|jednorodzinn))/i,
);
const NA_DZIALCE = pl(/(?:na|w granicach|w obrębie|dla) (?:\w+ ){0,3}?(?:dział|teren\w* (?:inwest|dział))/i);
const BEZ_PODZIEMIA = pl(
  /(?:zakaz\w*|nie dopuszcza)(?: się)?(?:\s+[^\s.;]+){0,6}?\s+(?:kondygnacj\w+ podziemn|podpiwnicz|piwnic|garaż\w+ podziemn|części podziemn)/i,
);

/** `cudzy` mówi, czy fragment zdania wymienia tylko inne tereny niż ten, o który pytamy. */
export function zasadyZPunktow(
  punkty: Punkt[],
  z: Zabudowa,
  cudzy: (t: string) => boolean = () => false,
): OdczytanaZasada[] {
  const lista = zdania(punkty);
  const wynik: OdczytanaZasada[] = [];
  const dodaj = (x: OdczytanaZasada | undefined) => {
    if (x) wynik.push(x);
  };
  dodaj(dach(lista, z));
  dodaj(poddasze(lista, z));
  const zMetrow = (pole: 'okap' | 'front' | 'elewacja', x: { v: number; cytat: string } | undefined) =>
    dodaj(x && { pole, wartosc: x.v, cytat: x.cytat });
  zMetrow(
    'okap',
    metry(
      lista,
      pl(/(?:do|w)\s+(?:poziomu\s+|wysokości\s+)?(?:okap|gzyms|(?:górnej )?krawędzi elewacji)\w*|(?:okap|gzyms)\w*/i),
      [2.4, 14],
      'gora',
      z,
      cudzy,
    ),
  );
  zMetrow(
    'front',
    metry(
      lista,
      pl(/szerokoś\w* (?!elewacj)(?:\w+ )?front\w*(?! elewacj)|(?<!od )front\w* (?:now\w+ )?(?:wydziel\w+ )?dział\w*/i),
      [4, 80],
      'dol',
      z,
      cudzy,
    ),
  );
  zMetrow(
    'elewacja',
    metry(lista, pl(/(?:szerokoś|długoś)\w* (?:\w+ )?elewacj\w*|elewacj\w* frontow\w*/i), [5, 150], 'gora', z, cudzy),
  );
  for (const { tekst, nad, cytat } of lista) {
    const t = tekst.split(WYJATKI)[0] ?? tekst;
    if (
      !wynik.some((x) => x.pole === 'jedenDom') &&
      JEDEN_DOM.test(t) &&
      NA_DZIALCE.test(`${nad} ${t}`) &&
      !ISTNIEJACE.test(t)
    )
      dodaj({ pole: 'jedenDom', wartosc: true, cytat });
    if (
      !wynik.some((x) => x.pole === 'bezPodziemia') &&
      BEZ_PODZIEMIA.test(`${nad} ${t}`) &&
      !/stref|narażon|zalew/i.test(t)
    )
      dodaj({ pole: 'bezPodziemia', wartosc: true, cytat });
  }
  return wynik;
}
