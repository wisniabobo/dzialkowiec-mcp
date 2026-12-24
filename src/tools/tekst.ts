import type { Analiza, Teren } from '../analiza.js';
import type { ProjektZDxf } from '../cad/projekt.js';
import type { OdczytanaZasada, OdczytanyLimit, OdczytLimitow } from '../data/limity.js';
import type { PlanOgolny, StanPlanistyczny, StrefaPog } from '../data/plany.js';
import { drogaPubliczna, niebudowlany, tenSamSymbol } from '../data/symbole.js';
import type { Transakcja } from '../data/transakcje.js';
import { POZA_ZASIEGIEM, type Zagrozenie } from '../data/zagrozenia.js';
import type { PrzedzialCeny } from '../engine/cena.js';
import { ocenIstniejace } from '../engine/istniejace.js';
import { uzytkowa } from '../engine/pum.js';
import { czyDomy, RODZAJE } from '../engine/rodzaje.js';
import type { Wariant, Zabudowa } from '../engine/typy.js';
import { czasPozwolenia, WZORCE } from '../engine/wzorce.js';
import { przepis } from '../law/zrodla.js';
import { dokladnosc, pl, proc } from './podpis.js';
import { opisBudynku, opisZastanych } from './zastane.js';

export { dokladnosc, pl, proc, SPRAWDZ, zastrzezenie } from './podpis.js';

/**
 * Odpowiedzi dla modelu: krótkie linie zamiast JSON-a. Każda liczba ma jednostkę, a przy limitach jest
 * źródło, żeby model nie musiał zgadywać ani dopytywać.
 */

const linie = (...l: (string | false | null | undefined)[]) => l.filter(Boolean).join('\n');

export function naglowekDzialki(t: Teren): string {
  const e = t.ewid[0];
  if (!e) return '';
  const gdzie = [e.gmina, `obręb ${e.obreb}`, `pow. ${e.powiat}`, `woj. ${e.wojewodztwo}`].join(', ');
  return `${t.ewid.length > 1 ? `Działek ${t.ewid.length}: ` : 'Działka '}${t.nazwa} (${gdzie})`;
}

export function opisDzialki(t: Teren): string {
  const k = t.ksztalt;
  const boki = t.dzialka.boki
    .filter((b) => b.dlugosc >= 3)
    .slice(0, 12)
    .map(
      (b) =>
        `${b.id} ${pl(b.dlugosc)} m ${b.strona}${b.sasiedztwo === 'nieznane' ? '' : ` (${b.sasiedztwo}${b.opis ? ` ${b.opis}` : ''})`}`,
    )
    .join('; ');
  return linie(
    naglowekDzialki(t),
    t.czesci.length > 1 &&
      `Teren w ${t.czesci.length} osobnych częściach: ${t.czesci.map((c) => `${pl(c.powierzchnia)} m²`).join(', ')}`,
    `Powierzchnia ${pl(t.dzialka.powierzchnia)} m²${t.ewidencja?.powierzchnia ? ` (w ewidencji ${pl(t.ewidencja.powierzchnia)})` : ''}, wymiary ${t.czesci.length > 1 ? 'największej części ' : ''}ok. ${pl(k.dlugosc)} × ${pl(k.szerokosc)} m${k.regularnosc < 0.75 ? ', kształt nieregularny' : ''}${k.kwadrat16 ? '' : ', wąska: nie mieści kwadratu 16 × 16 m, więc dom może stanąć przy granicy (WT 2026 § 11 ust. 3)'}`,
    `Boki: ${boki}`,
    t.ewidencja &&
      [
        t.ewidencja.uzytki.length && `Użytki: ${t.ewidencja.uzytki.join(', ')}`,
        t.ewidencja.wlasnosc && `właściciel: ${t.ewidencja.wlasnosc}`,
      ]
        .filter(Boolean)
        .join('; '),
    stoiNaDzialce(t),
    dojazd(t),
    wolneObok(t),
  );
}

/** Co już stoi. Bez tego koncepcja wyglądałaby jak plan pustego pola. */
function stoiNaDzialce(t: Teren): string {
  if (!t.osm) return 'Zabudowa działki: nie udało się sprawdzić, co na niej stoi.';
  const s = ocenIstniejace(t.osm.naDzialce, t.dzialka);
  if (!s) return 'Zabudowa działki: w ewidencji i na mapie nie widać na niej budynków.';
  const intensywnosc = s.niepelne ? '' : `, intensywność ok. ${pl(s.calkowita / t.dzialka.powierzchnia, 2)}`;
  return `NA DZIAŁCE STOI: ${s.budynki.slice(0, 8).map(opisBudynku).join('; ')}${s.budynki.length > 8 ? ` i ${s.budynki.length - 8} mniejszych` : ''}. Razem ${proc(s.zabudowa / t.dzialka.powierzchnia)} działki${intensywnosc}.`;
}

/** Dokupienie sąsiedniej działki bywa tańsze niż walka o każdy metr na wąskiej, więc podajemy kandydatów. */
function wolneObok(t: Teren): string | false {
  const mala = t.ewid.length === 1 && (t.dzialka.powierzchnia < 600 || !t.ksztalt.kwadrat16);
  const lista = [...t.wolne].sort((a, b) => b.powierzchnia - a.powierzchnia).slice(0, 6);
  if (!lista.length) return mala && 'Sama działka jest mała. Jeśli sąsiednie też wchodzą w grę, podaj wszystkie naraz.';
  return `Niezabudowane działki obok: ${lista.map((w) => `${w.id} (${pl(w.powierzchnia)} m², bok ${w.bok})`).join(', ')}.${mala ? ' Sama działka jest mała; jeśli któraś z nich wchodzi w grę, podaj je razem.' : ''}`;
}

function dojazd(t: Teren): string {
  const boki = t.dzialka.boki.filter((b) => b.sasiedztwo === 'droga');
  return boki.length
    ? `Dojazd: od boku ${boki.map((b) => b.id).join(', ')}. Sprawdź, czy to droga publiczna; jeśli prywatna, potrzebna służebność.`
    : 'Dojazd: nie widać drogi przy działce. Brak dostępu do drogi publicznej blokuje budowę.';
}

const strefaTekst = (s: StrefaPog): string => {
  const p = [
    s.intensywnosc !== undefined && `intensywność do ${pl(s.intensywnosc, 2)}`,
    s.wysokosc !== undefined && `wysokość do ${pl(s.wysokosc, 1)} m`,
    s.zabudowa !== undefined && `zabudowa do ${proc(s.zabudowa)}`,
    s.zielen !== undefined && `zieleń od ${proc(s.zielen)}`,
  ].filter(Boolean);
  return `${s.oznaczenie} ${s.nazwa.toLowerCase()}${p.length ? ` (${p.join(', ')})` : ''}`;
};
const ogolny = (p: PlanOgolny) => p.strefy.map(strefaTekst).join('; ') || 'strefa nieustalona';

const BRAK_PLANU =
  'Plan miejscowy: nie ma go w Rejestrze Urbanistycznym, w serwisie gminy ani na krajowej mapie planów. Rejestry bywają niepełne, więc przed zakupem potwierdź to w gminie.';

/** Polecenie dla czatu, gdy program sam nie zna symbolu: rysunek trzeba odczytać wzrokiem, a wątpliwość nazwać. */
export const ODCZYTAJ_RYSUNEK =
  'Poniżej rysunek planu, działka w czerwonym obrysie, północ u góry. Odczytaj z niego: czy plan obejmuje działkę, symbol terenu (jeśli przez działkę biegnie granica, oba symbole i udział każdego), linie zabudowy i strefy. Nie widać wyraźnie? Napisz to wprost i skieruj po wypis i wyrys do gminy. Nie zgaduj i nie pisz, że planu nie ma.';

export function ostrzezenieTerenu(symbol: string | undefined): string | false {
  const co = niebudowlany(symbol);
  return (
    !!co &&
    `UWAGA: symbol ${symbol} oznacza zwykle: ${co}. Na takim terenie plan na ogół nie pozwala postawić budynku, więc najpierw sprawdź uchwałę, a dopiero potem licz PUM.`
  );
}

const LIMITY: Record<OdczytanyLimit['pole'], (v: number) => string> = {
  intensywnosc: (v) => `intensywność do ${pl(v, 3)}`,
  zabudowa: (v) => `zabudowa do ${pl(v * 100, 1)}%`,
  zabudowaM2: (v) => `powierzchnia zabudowy do ${pl(v)} m²`,
  zielen: (v) => `zieleń od ${pl(v * 100, 1)}%`,
  wysokosc: (v) => `wysokość do ${pl(v, 1)} m`,
  kondygnacje: (v) => `do ${pl(v)} kondygnacji`,
  parking: (v) => `parking ${pl(v, 2)}`,
  minDzialka: (v) => `działka od ${pl(v)} m²`,
};
const DACHY = { plaski: 'dach płaski', stromy: 'dach stromy', dowolny: 'dach płaski albo stromy' } as const;
/** Zasada kształtowania zabudowy jednym zwrotem, np. „dach stromy 30–45°”. */
export function zasadaSlowem(z: OdczytanaZasada): string {
  switch (z.pole) {
    case 'dach':
      return `${DACHY[z.wartosc]}${z.kat ? ` ${z.kat[0] === z.kat[1] ? pl(z.kat[0]) : `${pl(z.kat[0])}–${pl(z.kat[1])}`}°` : ''}`;
    case 'poddasze':
      return z.razem
        ? `${pl(z.razem)}. kondygnacja tylko w poddaszu`
        : z.wartosc === 'dodatkowe'
          ? 'poddasze użytkowe ponad liczbę kondygnacji'
          : 'ostatnia kondygnacja w poddaszu';
    case 'okap':
      return `okap do ${pl(z.wartosc, 1)} m`;
    case 'kalenica':
      return `z dachem stromym do ${pl(z.wartosc, 1)} m`;
    case 'front':
      return `front działki od ${pl(z.wartosc, 1)} m`;
    case 'elewacja':
      return `elewacja frontowa do ${pl(z.wartosc, 1)} m`;
    case 'jedenDom':
      return 'jeden budynek mieszkalny na działce';
    case 'bezPodziemia':
      return 'zakaz kondygnacji podziemnych';
    case 'minIntensywnosc':
      return `intensywność od ${pl(z.wartosc, 2)}`;
    case 'minWysokosc':
      return `wysokość od ${pl(z.wartosc, 1)} m`;
    case 'minKondygnacje':
      return `od ${pl(z.wartosc)} kondygnacji`;
  }
}
const limitSlowem = (l: OdczytanyLimit): string =>
  `${LIMITY[l.pole](l.wartosc)}${l.inne ? ` (w tekście są też: ${l.inne.map((v) => LIMITY[l.pole](v)).join(', ')})` : ''}`;

/** Odczyt programu do porównania z tekstem. Ostatnie słowo ma uchwała, więc czat dostaje polecenie sprawdzenia. */
export function opisOdczytu(o: OdczytLimitow, symbol: string): string | false {
  const zakaz =
    !!o.zakaz &&
    `STOP: uchwała zakazuje stawiania budynków na terenie ${symbol}: „${o.zakaz}”. Sprawdź w tekście niżej, czy zakaz obejmuje całą działkę i jakie są wyjątki. Powiedz o tym użytkownikowi na początku i nie licz PUM, dopóki sam nie zdecyduje.`;
  const zasady = o.zasady.length > 0 && `Zasady zabudowy: ${o.zasady.map(zasadaSlowem).join('; ')}.`;
  if (!o.limity.length) return linie(zakaz, zasady) || false;
  return linie(
    zakaz,
    `Program odczytał dla ${symbol}: ${o.limity.map(limitSlowem).join('; ')}. Porównaj każdą liczbę z tekstem niżej; przy różnicy rację ma uchwała.`,
    zasady,
    o.wStrefie.length > 0 &&
      `Tylko w strefie z rysunku planu: ${o.wStrefie.map(limitSlowem).join('; ')}. Sprawdź na rysunku, czy działka w niej leży.`,
  );
}

/** Co zrobić, gdy gmina nie podaje adresu uchwały: czat może jej poszukać, a jak nie, prosi o plik. */
export function gdzieUchwala(p: StanPlanistyczny, t: Teren): string {
  const akt = p.mpzp.akty.find((a) => a.obowiazuje);
  const co = akt?.uchwala || akt?.tytul || `miejscowy plan zagospodarowania, obręb ${t.ewid[0]?.obreb ?? ''}`;
  return `Linku do uchwały nie ma. Poszukaj jej w internecie (BIP albo dziennik urzędowy województwa; gmina ${t.ewid[0]?.gmina ?? ''}, „${co.slice(0, 140)}”) i podaj adres do czytaj_uchwale. Nie znajdziesz? Poproś o wgranie pliku uchwały albo wypisu z planu do rozmowy i odczytaj limity z niego.`;
}

/** W jakich terenach planu leży działka. Przy dokładnych granicach widać też, ile jej zabiera np. poszerzenie ulicy. */
function opisTerenow({ mpzp }: StanPlanistyczny): string {
  const t = (mpzp.tereny ?? []).filter((x) => x.udzial > 0.01);
  const nazwa = (x: (typeof t)[number]) => (x.nazwa ? ` ${x.nazwa.charAt(0).toLowerCase()}${x.nazwa.slice(1)}` : '');
  const linie = mpzp.linie?.length ? ' Linie zabudowy z rysunku planu program uwzględnia sam.' : '';
  if (t.length === 1 && t[0]) return `Teren ${t[0].symbol}${nazwa(t[0])} (cała działka).${linie}`;
  if (t.length > 1) {
    // Kto nie zna symboli, bierze „8KDD 28%” za kolejny teren do zabudowania.
    const obce = t.filter((x) => !tenSamSymbol(x.symbol, mpzp.symbol));
    const drogi = obce.filter((x) => drogaPubliczna(x.symbol)).map((x) => x.symbol);
    const inne = obce.filter((x) => !drogaPubliczna(x.symbol) && niebudowlany(x.symbol));
    const wyjasnienie = [
      drogi.length &&
        ` ${drogi.join(', ')} to pas pod drogę publiczną: nie zabudujesz go, a przy podziale działki przechodzi na gminę za odszkodowaniem (${przepis('NIERUCHOMOSCI', 'art. 98')}).`,
      ...inne.map((x) => ` ${x.symbol} to ${niebudowlany(x.symbol)}: tam budynku na ogół nie wolno stawiać.`),
    ]
      .filter(Boolean)
      .join('');
    return `Działka leży w kilku terenach planu: ${t.map((x) => `${x.symbol}${nazwa(x)} ${proc(x.udzial)}`).join('; ')}. Do obliczeń program bierze ${mpzp.symbol}; inny wskaż parametrem symbol.${wyjasnienie}${linie}`;
  }
  return mpzp.symbol ? `Teren ${mpzp.symbol}.` : 'Symbolu terenu urząd nie podaje.';
}

/** Co dziś wolno na działce i jaka jest droga do pozwolenia. */
export function opisPlanu(p: StanPlanistyczny): string {
  const obow = p.mpzp.akty.filter((a) => a.obowiazuje);
  const wToku = p.mpzp.akty.filter((a) => !a.obowiazuje);
  const wiersze: (string | false)[] = [];
  switch (p.sciezka) {
    case 'mpzp': {
      const akty = obow
        .filter((a) => a.tytul || a.uchwala)
        .map((a) => ` „${a.tytul || a.uchwala}”${a.od ? ` (od ${a.od})` : ''}`)
        .join(';');
      wiersze.push(
        p.mpzp.dowod === 'rysunek'
          ? 'Plan miejscowy: jest. Na działce leży rysunek planu, ale gmina nie podała do krajowych usług jego tytułu ani uchwały. Potwierdź w gminie, który plan obowiązuje.'
          : `Plan miejscowy: obowiązuje${p.mpzp.dowod === 'gmina' ? ' (według serwisu gminy)' : ''}.${akty}`,
        opisTerenow(p),
        'Droga: pozwolenie na budowę zgodne z planem, bez decyzji WZ.',
      );
      break;
    }
    case 'mpzp-niepewny':
      wiersze.push(
        'Plan miejscowy: do ustalenia z rysunku. Krajowa mapa pokazuje rysunek planu na działce albo tuż przy niej, ale gmina nie podaje opisu.',
        'Droga: jeśli rysunek obejmuje działkę, obowiązuje plan i pozwolenie dostaniesz bez WZ. Jeśli nie, potrzebna będzie decyzja WZ.',
      );
      break;
    case 'wz-mozliwe':
      wiersze.push(
        `${BRAK_PLANU} Plan ogólny obowiązuje, a działka leży w obszarze uzupełnienia zabudowy.`,
        `Droga: decyzja o warunkach zabudowy (urząd ma 90 dni, ważna 5 lat), potem pozwolenie na budowę. ${WZ_PRAWO}`,
      );
      break;
    case 'wz-poza-ouz':
      wiersze.push(
        `${BRAK_PLANU} Plan ogólny obowiązuje, ale działka leży POZA obszarem uzupełnienia zabudowy, więc na nowy budynek nie dostaniesz WZ (${przepis('UPZP', 'art. 61 ust. 1 pkt 1a')}).`,
        'Droga: tylko plan miejscowy albo zintegrowany plan inwestycyjny (ZPI) za zgodą rady gminy.',
      );
      break;
    case 'brak-planu-ogolnego':
      wiersze.push(
        `${BRAK_PLANU} Uchwalonego planu ogólnego też nie ma w rejestrach. Wniosek o WZ złożony od 1 września 2026 r. nie da decyzji, dopóki plan ogólny nie wejdzie w życie (${przepis('UPZP_2023', 'art. 59 ust. 3')}).`,
        'Droga: zapytaj sprzedającego o ważną decyzję WZ (starsza działa nadal) i urząd gminy o termin planu ogólnego. Bez planu miejscowego i bez ważnej WZ nowej budowy dziś tu nie rozpoczniesz.',
      );
      break;
    default:
      wiersze.push(
        'Plan miejscowy: nieustalony, bo serwis gminy albo rejestr zwrócił błąd. To nie znaczy, że planu nie ma. Poproś w gminie o wypis z planu albo zaświadczenie, że działka nie jest nim objęta.',
      );
  }
  if (p.mpzp.planObok !== undefined)
    wiersze.push(`Najbliższy plan miejscowy zaczyna się ok. ${pl(p.mpzp.planObok)} m od działki i jej nie obejmuje.`);
  if (p.pog)
    wiersze.push(
      `Plan ogólny${p.pog.od ? ` (od ${p.pog.od})` : ''}: ${ogolny(p.pog)}${p.pog.srodmiejska ? '; zabudowa śródmiejska' : ''}`,
    );
  if (p.pogProjekt?.strefy.length)
    wiersze.push(
      `Projekt planu ogólnego (jeszcze nie obowiązuje): ${ogolny(p.pogProjekt)}${p.pogProjekt.ouz ? '; w obszarze uzupełnienia zabudowy' : ''}`,
    );
  if (wToku.length)
    wiersze.push(
      `W przygotowaniu: ${wToku.map((a) => `„${a.tytul}” (${a.status})`).join('; ')}. Gmina może zawiesić WZ.`,
    );
  return linie(...wiersze);
}
export const WZ_PRAWO =
  'Od 1 stycznia 2027 r. do wniosku o WZ trzeba mieć prawo do dysponowania nieruchomością (Dz.U. 2026 poz. 781), więc zadbaj o zgodę właściciela w umowie przedwstępnej.';

const ZNAK = { stop: 'STOP', uwaga: 'UWAGA', 'brak danych': 'BRAK DANYCH', ok: 'OK' } as const;

/** Skrót: szczegóły tylko przy problemach, reszta w jednej linii. */
export function opisZagrozen(z: Zagrozenie[], pelny = false): string {
  const wazne = z.filter((x) => x.poziom === 'stop' || x.poziom === 'uwaga');
  const nieznane = z.filter((x) => x.poziom === 'brak danych');
  const dobre = z.filter((x) => x.poziom === 'ok');
  const jeden = (x: Zagrozenie) =>
    pelny
      ? linie(
          `${ZNAK[x.poziom]} ${x.nazwa}: ${x.fakt}`,
          x.skutek && `  Skutek: ${x.skutek}`,
          x.zrob && x.poziom !== 'ok' && `  Zrób: ${x.zrob}`,
          x.zrodlo && `  Źródło: ${x.zrodlo}`,
        )
      : `${ZNAK[x.poziom]} ${x.nazwa}: ${x.fakt}${x.poziom === 'stop' && x.skutek ? `. ${x.skutek}` : ''}`;
  return linie(
    ...wazne.map(jeden),
    pelny
      ? dobre.map(jeden).join('\n')
      : dobre.length > 0 && `Czysto: ${dobre.map((x) => x.nazwa.toLowerCase()).join(', ')}`,
    nieznane.length > 0 &&
      (pelny
        ? nieznane.map(jeden).join('\n')
        : `Brak danych: ${nieznane.map((x) => x.nazwa.toLowerCase()).join(', ')}`),
  );
}
export const nieSprawdzone = () => `Tego narzędzie nie sprawdza: ${POZA_ZASIEGIEM.join('; ')}.`;

/** `powiedziane` zbiera uwagi z poprzednich wariantów, żeby nie powtarzać tych samych zdań. */
export function opisWariantu(w: Wariant, zabudowa: Zabudowa, powiedziane = new Set<string>()): string {
  const p = w.powierzchnie;
  const b = w.bryly[0];
  const rodzaj = RODZAJE[zabudowa];
  const lokale = !rodzaj.mieszkalny
    ? ''
    : czyDomy(zabudowa)
      ? `, ${w.mieszkania} dom.`
      : `, ok. ${w.mieszkania} mieszkań`;
  const glowna = rodzaj.mieszkalny ? p.pum : p.uslugi;
  const s = w.stanowiska;
  const zle = w.kontrole.filter((k) => k.status === 'niespełnione');
  const uwagi = w.kontrole
    .filter((k) => k.status === 'uwaga')
    .map((k) => `${k.nazwa.toLowerCase()}: ${k.opis}`)
    .filter((u) => !powiedziane.has(u));
  for (const u of uwagi) powiedziane.add(u);
  return linie(
    `${w.id} ${w.nazwa}: ${rodzaj.powierzchnia} ${pl(glowna)} m²${p.pum && p.uslugi ? ` + usługi ${pl(p.uslugi)} m²` : ''}${lokale}; ${w.bryly.length} bud. po ${b?.kondygnacje} kond. (${b?.dach ? `${b.dach.poddasze ? 'ostatnia w poddaszu, ' : ''}dach ${pl(b.dach.kat)}°, okap ${pl(b.dach.okap, 1)} m, kalenica ` : ''}${pl(b?.wysokosc ?? 0, 1)} m)`,
    `  Powierzchnia całkowita ${pl(p.calkowita)} m² (z tego ${proc(uzytkowa(p) / p.calkowita)} użytkowej), zabudowa ${proc(w.udzialZabudowy)}, intensywność ${pl(w.intensywnosc, 2)}, zieleń ${proc(w.zielen)}, parking ${s.podziemne ? `${s.podziemne} w garażu (${w.teren.garaz?.poziomy ?? 1} poz.)` : `${s.naziemne} na terenie`}`,
    `  Ogranicza: ${w.ogranicza}`,
    zle.length > 0 && `  NIEZGODNE: ${zle.map((k) => `${k.nazwa}: ${k.opis} (${k.podstawa})`).join('; ')}`,
    uwagi.length > 0 && `  Uwaga: ${uwagi.join('; ')}`,
    !!w.chwyty?.length && `  Jak: ${(w.chwyty ?? []).map((c) => `${c.co} [${c.podstawa}; ${c.haczyk}]`).join('; ')}`,
  );
}

/** Z rejestru GUNB: ile czeka się na pozwolenie w powiecie działki. */
export function opisCzasuPozwolenia(idDzialki: string | undefined): string {
  const [b, d] = [czasPozwolenia(idDzialki, 'blok'), czasPozwolenia(idDzialki, 'dom')];
  const jeden = (n: string, c: typeof b) =>
    `${n} zwykle ${c.mediana} dni, co czwarty ponad ${c.dlugo} (${pl(c.decyzji)} decyzji${c.lokalne ? '' : ' w kraju'})`;
  return `Pozwolenie na budowę w tym powiecie: ${jeden('blok', b)}; ${jeden('dom', d)}. Rejestr GUNB, 3 lata do ${WZORCE.stan}.`;
}

export function opisChlonnosci(a: Analiza): string {
  const c = a.wynik;
  const powiedziane = new Set<string>();
  return linie(
    `Chłonność, zabudowa ${c.zabudowa}, teren ${pl(c.dzialka.powierzchnia)} m² [analiza ${a.id}]`,
    ...opisZastanych(c),
    `Limity: ${c.parametry.map((p) => `${p.nazwa.toLowerCase()} ${p.tekst}${p.pochodzenie === 'założenie' ? ' [założenie]' : ''}`).join('; ')}${a.zrodloLimitow ? ` (źródło: ${a.zrodloLimitow})` : ''}`,
    ...c.warianty.map((w) => opisWariantu(w, c.zabudowa, powiedziane)),
    c.dzwignie.length > 0 &&
      `Co dałoby więcej powierzchni: ${c.dzwignie.map((d) => `${d.zmiana}: +${pl(d.pum)} m²`).join('; ')}`,
    c.uwagi.length > 0 && `Zastrzeżenia: ${c.uwagi.join(' ')}`,
    ...opisPozostalych(a),
    c.warianty.length > 0 && dokladnosc(c.zabudowa),
  );
}

/** Części terenu przedzielone drogą albo cudzą działką: po jednej linii i suma. */
function opisPozostalych(a: Analiza): string[] {
  if (!a.pozostale.length) return [];
  const wszystkie = [a, ...a.pozostale];
  const { mieszkalny, powierzchnia } = RODZAJE[a.wynik.zabudowa];
  const suma = (f: (w: Wariant) => number) =>
    wszystkie.reduce((s, x) => s + (x.wynik.warianty[0] ? f(x.wynik.warianty[0]) : 0), 0);
  return [
    `Powyżej największa część terenu (${a.teren.nazwa}). Pozostałe, liczone osobno:`,
    ...a.pozostale.map((x) => {
      const w = x.wynik.warianty[0];
      return `- ${x.teren.nazwa} (${pl(x.teren.dzialka.powierzchnia)} m²): ${w ? `${pl(uzytkowa(w.powierzchnie))} m² (${powierzchnia})${mieszkalny ? `, ${w.mieszkania} ${czyDomy(a.wynik.zabudowa) ? 'dom.' : 'mieszk.'}` : ''} [analiza ${x.id}]` : (x.wynik.uwagi[0] ?? 'nic się nie mieści')}`;
    }),
    `Razem w najlepszych wariantach: ${pl(suma((w) => uzytkowa(w.powierzchnie)))} m²${mieszkalny ? `, ${suma((w) => w.mieszkania)} lokali` : ''}.`,
  ];
}

/** Projekt architekta obok wariantu narzędzia przy tych samych limitach. */
export function opisProjektu(o: Analiza, p: ProjektZDxf, wzor: Analiza): string {
  const c = o.wynik;
  const w = c.warianty[0] as Wariant;
  const naj = wzor.wynik.warianty[0];
  const [mam, moglo] = [w, naj].map((x) => (x ? uzytkowa(x.powierzchnie) : 0)) as [number, number];
  const roznica = moglo - mam;
  return linie(
    `Projekt z rysunku: ${p.budynki.length} bud., warstwy ${p.warstwy.join(', ')}, układ ${p.uklad} [analiza ${o.id}]`,
    opisWariantu(w, c.zabudowa).replace(/^ {2}Ogranicza:.*\n?/m, ''),
    w.kontrole.some((k) => k.status === 'niespełnione')
      ? null
      : 'Wszystkie sprawdzane warunki są spełnione albo wymagają tylko uwagi.',
    naj &&
      (roznica > mam * 0.03
        ? `Rezerwa: przy tych samych limitach wariant ${naj.id} (${naj.nazwa.toLowerCase()}) daje ${pl(moglo)} m², czyli o ${pl(roznica)} m² więcej.`
        : 'Projekt wykorzystuje działkę co najmniej tak dobrze jak wariant policzony przez narzędzie.'),
    'Parking, dojazdy i plac zabaw rozmieszcza narzędzie, bo sprawdza, czy się mieszczą; nie są odczytane z rysunku.',
    dokladnosc(c.zabudowa),
  );
}

export function opisTransakcji(t: Transakcja[], rodzaj: string, promien: number, od: string, ile: number): string {
  if (!t.length)
    return `Brak transakcji (${rodzaj}) w promieniu ${promien} m od ${od}. Nie każdy powiat zasila rejestr.`;
  const widoczne = t.slice(0, ile);
  return linie(
    `Rejestr Cen Nieruchomości, ${rodzaj}, promień ${promien} m, od ${od}: ${t.length} transakcji${t.length > ile ? `, poniżej ${ile} najnowszych` : ''}`,
    'data | m² | cena zł | zł/m² | odległość m | opis',
    ...widoczne.map((x) =>
      [
        x.data,
        pl(x.powierzchnia, 1),
        pl(x.cena),
        pl(x.zaMetr),
        x.odleglosc,
        [x.rynek && `rynek ${x.rynek}`, x.opis].filter(Boolean).join(', '),
      ].join(' | '),
    ),
    'To surowe ceny z aktów, bez wyceny.',
  );
}

export function opisCeny(p: PrzedzialCeny | null, t: Teren): string {
  if (!p) return 'Szacunek ceny: za mało podobnych transakcji (potrzeba co najmniej pięciu). Zwiększ promień.';
  return `Szacunek ceny, bardzo, bardzo orientacyjny: ${pl(p.calosc.dolny)}–${pl(p.calosc.gorny)} zł za ${pl(t.dzialka.powierzchnia)} m². To środkowa połowa cen z ${p.ile} transakcji podobnej wielkości (${pl(p.zaMetr.dolny)}–${pl(p.zaMetr.gorny)} zł/m², mediana ${pl(p.zaMetr.srodek)}). Nie uwzględnia planu, kształtu ani uzbrojenia i nie zastępuje rzeczoznawcy.`;
}

export function opisInwestora(
  i: { powierzchnia: number; cena_m2: number; koszt_m2: number; marza_proc: number },
  grunt: number,
): string {
  const wzor = `${pl(i.powierzchnia)} m² × (${pl(i.cena_m2)} zł − ${pl(i.marza_proc)}% marży − ${pl(i.koszt_m2)} zł kosztu)`;
  return grunt > 0
    ? `Rachunek dewelopera (metoda pozostałościowa, liczby użytkownika): za grunt najwyżej ok. ${pl(grunt)} zł = ${wzor}.`
    : `Rachunek dewelopera (liczby użytkownika): na grunt nic nie zostaje, bo ${wzor} daje ${pl(grunt)} zł.`;
}
