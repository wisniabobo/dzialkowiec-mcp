/**
 * Składa `przyklad.pdf`: prawdziwy blok obok wyniku narzędzia, droga od uchwały do PUM i rozkład błędu
 * na wszystkich działkach z porównania. Liczy bieżącym silnikiem, więc po zmianie w kodzie wystarczy powtórzyć.
 *
 *   npm run przyklad                      z danych zapisanych w repozytorium
 *   npm run przyklad -- <katalog-danych>  najpierw odświeża je wynikiem npm run porownanie
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { uzytkowa } from '../src/engine/pum.js';
import type { Wariant } from '../src/engine/typy.js';
import { WZORCE } from '../src/engine/wzorce.js';
import { doPuwg } from '../src/geo/dzialka.js';
import { type Obszar, type Prostokat, pole, ramka } from '../src/geo/geometria.js';
import { zPuwg92 } from '../src/geo/puwg.js';
import { PODSTAWY } from '../src/law/wt.js';
import { aksonometria } from '../src/render/aksonometria.js';
import { Arkusze, dataPl, LINIA, MM, nowyDokument, POLE, pl, proc, SZARY, TUSZ } from '../src/render/arkusze.js';
import { rysujRzut } from '../src/render/rzut.js';
import { scenaWyniku } from '../src/render/scena.js';
import { SPRAWDZ } from '../src/tools/tekst.js';
import { WERSJA } from '../src/zasoby.js';
import { type Blok, bloki, type Porownanie, policzBlok, type TerenBloku } from './bloki.js';

/** Działki pokazane na rysunkach: główny przykład, wynik typowy i dwa chybione. */
const POKAZANE = {
  glowny: '126102_9.0042.796',
  typowy: '066301_1.0030.AR_1.37/10',
  zaMalo: '126104_9.0015.290',
  zaDuzo: '126104_9.0057.56/59',
};
const CSV = 'nauka/porownanie.csv';
const PROBA = 'nauka/porownanie.json';
const PRZYPADKI = 'nauka/przyklad.json';
const PLANY = 'nauka/plany.json';

interface Wiersz {
  dzialka: string;
  rok: number;
  kondygnacje: number;
  dzialka_m2: number;
  zabudowa_m2: number;
  mieszkan: number;
  pum: number;
  pum_narzedzia: number;
  pum_maksymalny: number | null;
  mieszkan_narzedzia: number;
  ogranicza: string;
}

/** Wynik jednego procesu porównania (5-porownanie.ts). */
interface Czesc {
  blokow: number;
  /** Ile bloków pominięto i dlaczego. */
  odpadly: Record<string, number>;
  wyniki: Record<string, number | string | null>[];
}

const [DANE] = process.argv.slice(2);
if (DANE) odswiez(DANE);

/** Przenosi do repozytorium wyniki porównania i dane czterech pokazanych działek. */
function odswiez(dane: string): void {
  const katalog = join(dane, 'porownanie');
  const czesci = readdirSync(katalog)
    .filter((f) => /^\d+-\d+\.json$/.test(f))
    .map((f) => JSON.parse(readFileSync(join(katalog, f), 'utf8')) as Czesc);
  const odpadly: Record<string, number> = {};
  for (const c of czesci) for (const [k, n] of Object.entries(c.odpadly)) odpadly[k] = (odpadly[k] ?? 0) + n;
  writeFileSync(PROBA, `${JSON.stringify({ blokow: czesci.reduce((s, c) => s + c.blokow, 0), odpadly }, null, 2)}\n`);
  const wyniki = czesci.flatMap((c) => c.wyniki).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const naglowek =
    'dzialka;rok;kondygnacje;dzialka_m2;zabudowa_m2;mieszkan;pum;pum_narzedzia;pum_maksymalny;mieszkan_narzedzia;ogranicza';
  const wiersze = wyniki.map((w) =>
    [
      w.dzialka,
      w.rok,
      w.n,
      w.dzialka_m2,
      Math.round(Number(w.pz)),
      w.lokali,
      w.pum,
      w.narzedzie,
      w.maks ?? '',
      w.mieszkan,
      w.ogranicza,
    ].join(';'),
  );
  writeFileSync(CSV, `${[naglowek, ...wiersze].join('\n')}\n`);
  const tereny = new Map(
    readFileSync(join(katalog, 'teren.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as TerenBloku)
      .map((t) => [t.id, t]),
  );
  const plany = JSON.parse(readFileSync(PLANY, 'utf8')) as ZapisPlanu[];
  const potrzebne = new Set([...Object.values(POKAZANE), ...plany.map((p) => p.dzialka)]);
  const przypadki = bloki(dane)
    .filter((b) => potrzebne.has(b.dzialka) && tereny.has(b.id))
    .map((blok) => ({ blok, teren: tereny.get(blok.id) as TerenBloku }));
  writeFileSync(PRZYPADKI, `${JSON.stringify(przypadki)}\n`);
}

interface ZapisPlanu {
  dzialka: string;
  /** Symbol terenu, uchwała z datą i miejscem ogłoszenia, od kiedy obowiązuje. */
  teren: string;
  uchwala: string;
  z: string;
  dziennik: string;
  od: string;
  intensywnosc?: number;
  zabudowa?: number;
  zielen?: number;
  wysokosc?: number;
  miejscNaMieszkanie?: number;
}

const wiersze = readFileSync(CSV, 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((l): Wiersz => {
    const p = l.split(';');
    const [rok, kondygnacje, dzialka_m2, zabudowa_m2, mieszkan, pum, pum_narzedzia] = p.slice(1, 8).map(Number);
    return {
      dzialka: p[0] as string,
      rok,
      kondygnacje,
      dzialka_m2,
      zabudowa_m2,
      mieszkan,
      pum,
      pum_narzedzia,
      pum_maksymalny: p[8] ? Number(p[8]) : null,
      mieszkan_narzedzia: Number(p[9]),
      ogranicza: p[10] ?? '',
    } as Wiersz;
  });
const przypadki = new Map(
  (JSON.parse(readFileSync(PRZYPADKI, 'utf8')) as { blok: Blok; teren: TerenBloku }[]).map((p) => [p.blok.dzialka, p]),
);
const plany = JSON.parse(readFileSync(PLANY, 'utf8')) as ZapisPlanu[];
const proba = JSON.parse(readFileSync(PROBA, 'utf8')) as Omit<Czesc, 'wyniki'>;

interface Przypadek extends Porownanie {
  blok: Blok;
  /** Wariant, który narzędzie stawia na pierwszym miejscu. */
  w: Wariant;
  roznica: number;
}
function przypadek(dzialka: string, zamiast?: Parameters<typeof policzBlok>[2]): Przypadek {
  const p = przypadki.get(dzialka);
  if (!p) throw new Error(`brak danych działki ${dzialka}`);
  const wynik = policzBlok(p.blok, p.teren, zamiast);
  if ('odpada' in wynik) throw new Error(`${dzialka}: ${wynik.odpada}`);
  const w = wynik.wynik.warianty[0] as Wariant;
  return { ...wynik, blok: p.blok, w, roznica: uzytkowa(w.powierzchnie) / p.blok.pum - 1 };
}

const znak = (v: number, m = 0) => {
  const n = pl(Math.abs(v) * 100, m);
  return `${n === '0' ? '' : v < 0 ? '−' : '+'}${n}%`;
};
const kwantyl = (t: number[], q: number) => {
  const s = [...t].sort((a, b) => a - b);
  const i = q * (s.length - 1);
  const [a, b] = [s[Math.floor(i)] as number, s[Math.ceil(i)] as number];
  return a + (b - a) * (i % 1);
};

const data = new Date();
const { doc, gotowe } = await nowyDokument({
  tytul: 'Działkowiec: co policzył, a co naprawdę stoi',
  temat: 'Porównanie wyników z budynkami z rejestrów publicznych',
  data,
});
const s = new Arkusze(doc, {
  dzialka: 'przykład na danych publicznych',
  analiza: ['Wersja', WERSJA],
  data: dataPl(data),
});

/** Budynek, który naprawdę stoi, narysowany tym samym pismem co koncepcja. */
function stojacy(p: Przypadek, okno: Prostokat, szerokosc: number): string {
  const pusty: Wariant = {
    ...p.w,
    bryly: p.stoi.map((rzut) => ({
      rzut,
      kondygnacje: p.blok.n,
      wysokosc: 1 + 3 * p.blok.n,
      glebokosc: 12,
      cokol: 0,
      wysokoscKondygnacji: 3,
    })),
    teren: { parkingi: [], dojazdy: [], dojscia: [], drzewa: [] },
  };
  return rysujRzut(p.dzialka, { wariant: pusty, okno, szerokosc, legenda: false, podpisy: false });
}
const policzony = (p: Przypadek, okno: Prostokat, szerokosc: number): string =>
  rysujRzut(p.dzialka, {
    wariant: p.w,
    obszarZabudowy: p.wynik.obszarZabudowy,
    okno,
    szerokosc,
    legenda: false,
    podpisy: false,
  });

/** Kadr o zadanym rozmiarze na papierze, ze środkiem działki pośrodku. */
function kadr(o: Obszar, szer: number, wys: number, skala: number): Prostokat {
  const b = ramka(o.flat());
  const m = (pt: number) => (pt * skala) / 1000 / MM / 2;
  const [x, y] = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  return { minX: x - m(szer), maxX: x + m(szer), minY: y - m(wys), maxY: y + m(wys) };
}

/** Dwa rysunki w tej samej skali: po lewej to, co stoi, po prawej wynik. */
function para(p: Przypadek, x: number, szer: number, wys: number, skala: number, piksele: number): void {
  const w = (szer - 10) / 2;
  const okno = kadr(p.dzialka.obrys, w, wys, skala);
  const y = s.y;
  for (const [i, [rysunek, opis]] of (
    [
      [stojacy(p, okno, piksele), 'Stoi'],
      [policzony(p, okno, piksele), 'Policzone'],
    ] as const
  ).entries()) {
    s.y = y;
    const lewy = x + i * (w + 10);
    s.svg(rysunek, lewy, w);
    s.kroj('polgruby', 9.5);
    s.doc.text(opis, lewy, y, { lineBreak: false });
  }
  s.y = y + wys;
}

const glowny = przypadek(POKAZANE.glowny);
{
  const { blok: b, w } = glowny;
  const p = w.powierzchnie;
  s.nowy('Stoi i policzone', '1:1000');
  s.tytul('Prawdziwy blok i wynik narzędzia');
  s.tekst(
    `Na działce ${b.dzialka} w Krakowie stoi blok, w którym pierwsze mieszkania sprzedano w ${b.rok} r. Wszystko o nim jest w publicznych rejestrach: obrys i kondygnacje w ewidencji budynków, a powierzchnie mieszkań w Rejestrze Cen Nieruchomości.`,
  );
  s.tekst(
    'Działkowiec dostał samą działkę i limity takie, jakie ten budynek wykorzystał: powierzchnię zabudowy, powierzchnię całkowitą, liczbę kondygnacji i odległość od ulicy. Kształt, położenie, garaż, zieleń i powierzchnię mieszkań ustalił sam.',
    { po: 10 },
  );
  const szerRysunkow = 112 * MM;
  const y = s.y;
  para(glowny, POLE.x, szerRysunkow, 118 * MM, 1000, 340);
  const dol = s.y;
  // Liczby obok rysunków: co stoi, co wyszło i jaka jest różnica.
  const x = POLE.x + szerRysunkow + 16;
  const szer = POLE.x + POLE.w - x;
  const kolumna = [0, 0.38, 0.74].map((u) => x + u * szer);
  const wiersz = (nazwa: string, stoi: string, wynik: string, roznica = '') => {
    s.kroj('zwykly', 8.4, SZARY);
    s.doc.text(nazwa, x, s.y, { lineBreak: false });
    s.kroj('waski', 12.5);
    s.doc.text(stoi, kolumna[0] as number, s.y + 11, { lineBreak: false });
    s.doc.text(wynik, kolumna[1] as number, s.y + 11, { lineBreak: false });
    s.kroj('zwykly', 9, SZARY);
    if (roznica) s.doc.text(roznica, kolumna[2] as number, s.y + 13, { width: szer * 0.26, align: 'right' });
    s.y += 35;
  };
  s.y = y;
  s.kroj('polgruby', 9.5);
  s.doc.text('Stoi', kolumna[0] as number, y, { lineBreak: false });
  s.doc.text('Policzone', kolumna[1] as number, y, { lineBreak: false });
  s.y = y + 21;
  const mieszkania = b.lokali;
  const metry = (v: number, m = 0) => `${pl(v, m)} m²`;
  wiersz('PUM', metry(b.pum), metry(uzytkowa(p)), znak(glowny.roznica, 1));
  wiersz('Powierzchnia całkowita', metry(b.pz * b.n), metry(p.calkowita), znak(p.calkowita / (b.pz * b.n) - 1));
  wiersz('Powierzchnia zabudowy', metry(b.pz), metry(p.zabudowy), znak(p.zabudowy / b.pz - 1));
  wiersz('Kondygnacje', `${b.n}`, `${w.bryly[0]?.kondygnacje}`);
  wiersz('Mieszkania', pl(mieszkania), pl(w.mieszkania), znak(w.mieszkania / mieszkania - 1));
  wiersz('Średnie mieszkanie', metry(b.pum / mieszkania, 1), metry(uzytkowa(p) / w.mieszkania, 1));
  s.tekst(
    'Mieszkań wyszło mniej, bo narzędzie przyjęło ich średnią wielkość z krakowskich transakcji, a w tym bloku są wyraźnie mniejsze. Tę wielkość można podać samemu.',
    { x, szer, r: 8.6, kolor: SZARY },
  );
  s.y = Math.max(dol, s.y) + 8;
  s.tekst(
    'Prawy rysunek nie jest skopiowany z lewego. Narzędzie nie zna kształtu stojącego budynku. Ułożyło własny wzdłuż granicy, w odległości wymaganej przepisami (czerwona linia), dlatego skręca w tym samym miejscu. To przykład udany. Jak często i o ile się myli, pokazują arkusze 3 i 4.',
    { po: 8 },
  );
  s.svg(aksonometria(scena(glowny), 0, { szerokosc: 1100, margines: 5, azymut: 285, pochylenie: 32 }), POLE.x, POLE.w);
}
{
  const { w } = glowny;
  const p = w.powierzchnie;
  s.nowy('Droga do wyniku');
  s.tytul(`Jak powstało ${pl(uzytkowa(p))} m²`);
  const [bliski] = glowny.wynik.odsuniecia.filter((o) => o.powod.includes('§ 11'));
  s.tabela(
    [{ szer: 26, kroj: 'polgruby' }, { szer: 92 }, { szer: 46 }],
    [
      [
        'Działka',
        `${pl(glowny.dzialka.powierzchnia)} m², ${glowny.dzialka.boki.length} boków, ulica od południowego wschodu`,
        'ewidencja gruntów (GUGiK)',
      ],
      [
        'Odległości',
        `${pl(bliski?.metry ?? 5)} m od sąsiadów, bo budynek ma ponad 4 kondygnacje; ${pl(glowny.ustalenia.liniaZabudowy ?? 0, 1)} m od ulicy`,
        `${PODSTAWY.granica}; linia istniejącego bloku`,
      ],
      [
        'Budynek',
        `jedna bryła, trakt ${pl(w.bryly[0]?.glebokosc ?? 0, 1)} m, ostatnia kondygnacja cofnięta`,
        'typowe wymiary polskich bloków (BDOT10k)',
      ],
      [
        'Garaż i teren',
        `${w.stanowiska.podziemne} miejsc pod ziemią (${w.teren.garaz?.poziomy ?? 1} poziomy), zieleń ${proc(w.zielen)}`,
        'założenie: 1,2 miejsca na mieszkanie, zieleń od 20%',
      ],
      [
        'Słońce',
        `${proc(w.slonce?.udzial ?? 0)} okien ma co najmniej ${pl(w.slonce?.wymaganeGodziny ?? 3)} godziny słońca w równonoc`,
        PODSTAWY.naslonecznienie,
      ],
    ],
    ['Krok', 'Co ustaliło narzędzie', 'Podstawa'],
  );
  s.naglowek('Od powierzchni całkowitej do PUM');
  const minus = (nazwa: string, v: number): string[][] => (v > 0.5 ? [[nazwa, `−${pl(v)} m²`]] : []);
  s.tabela(
    [{ szer: 100 }, { szer: 30, wyrownaj: 'right' }],
    [
      ['Powierzchnia całkowita, po obrysie wszystkich kondygnacji', `${pl(p.calkowita)} m²`],
      ...minus('Ściany zewnętrzne z ociepleniem', p.scianyZewnetrzne),
      ...minus('Klatki schodowe, windy, wejścia', p.komunikacja),
      ...minus('Rowerownia i pomieszczenia techniczne', p.pomocnicze),
      ...minus('Ściany wewnętrzne i szachty', p.przegrody),
      [`PUM, czyli ${proc(p.pum / p.calkowita)} powierzchni całkowitej`, `${pl(p.pum)} m²`],
    ],
    undefined,
    9.6,
    true,
  );
  s.tekst(
    `Ile zabierają ściany i klatki, narzędzie wie z danych: z ${pl(WZORCE.zrodla.budynkiWProbie)} polskich bloków, w których znana jest powierzchnia niemal każdego mieszkania.`,
    { r: 9.2, kolor: SZARY },
  );
  const maks = glowny.wynik.warianty.find((v) => v.id === 'MAKS');
  if (maks?.chwyty) {
    s.naglowek('Ile dałoby się wycisnąć');
    s.tekst(
      `Osobny wariant pokazuje legalne maksimum: ${pl(maks.powierzchnie.pum)} m², o ${proc(maks.powierzchnie.pum / p.pum - 1)} więcej niż wariant zwykły i o ${proc(maks.powierzchnie.pum / glowny.blok.pum - 1)} więcej, niż naprawdę zbudowano. Każdy zysk ma swoją cenę.`,
    );
    s.tabela(
      [{ szer: 62 }, { szer: 60 }, { szer: 38 }],
      maks.chwyty.map((c) => [`${c.co.charAt(0).toUpperCase()}${c.co.slice(1)}`, c.haczyk, c.podstawa]),
      ['Sposób', 'Co się za to płaci', 'Podstawa'],
      9,
    );
  }
}

/** Scena bez sąsiadów i ulic: na rysunku ma być widać sam budynek. */
function scena(p: Przypadek) {
  return scenaWyniku(p.wynik, {
    ...zPuwg92(doPuwg(p.dzialka, { x: 0, y: 0 })),
    analiza: '',
    tytul: 'Przykład',
    miejsce: '',
  });
}

const bledy = wiersze.map((x) => x.pum_narzedzia / x.pum - 1);
const bezwzgledne = bledy.map(Math.abs);
const wGranicy = (m: number) => bezwzgledne.filter((x) => x <= m).length / bledy.length;

/** Ile działek przypada na każde 10 punktów procentowych różnicy; środkowy słupek to najwyżej 5% w obie strony. */
function histogram(): string {
  const [W, H] = [1000, 318];
  const [lewy, dol, gora] = [40, 258, 34];
  const nr = bledy.map((x) => Math.round(x * 10));
  const [od, doo] = [Math.min(...nr), Math.max(...nr)];
  const ile = Array.from({ length: doo - od + 1 }, (_, i) => nr.filter((n) => n === od + i).length);
  const maks = Math.max(...ile);
  const krok = (W - lewy) / ile.length;
  const Y = (v: number) => dol - (v / maks) * (dol - gora - 18);
  const c: string[] = [];
  for (let v = 10; v < maks; v += 10)
    c.push(
      `<path d="M${lewy} ${Y(v)}L${W} ${Y(v)}" stroke="${LINIA}" stroke-width="1"/>`,
      `<text x="${lewy - 9}" y="${Y(v) + 5}" font-size="14" text-anchor="end" fill="${SZARY}">${v}</text>`,
    );
  for (const [i, n] of ile.entries()) {
    const x = lewy + i * krok;
    if (n)
      c.push(
        `<rect x="${x + 2}" y="${Y(n)}" width="${krok - 4}" height="${dol - Y(n)}" fill="#3f6f9f"/>`,
        `<text x="${x + krok / 2}" y="${Y(n) - 7}" font-size="15" text-anchor="middle" font-weight="600" fill="${TUSZ}">${n}</text>`,
      );
    const p = (od + i) * 10;
    c.push(
      `<text x="${x + krok / 2}" y="${dol + 21}" font-size="14" text-anchor="middle" fill="${SZARY}">${p ? `${p < 0 ? '−' : '+'}${Math.abs(p)}%` : '0%'}</text>`,
    );
  }
  c.push(
    `<path d="M${lewy} ${dol}L${W} ${dol}" stroke="${TUSZ}" stroke-width="1.4"/>`,
    `<text x="${lewy}" y="16" font-size="14.5" fill="${SZARY}">policzone mniej, niż stoi</text>`,
    `<text x="${W}" y="16" font-size="14.5" text-anchor="end" fill="${SZARY}">policzone więcej, niż stoi</text>`,
    `<text x="${(lewy + W) / 2}" y="${H - 10}" font-size="14.5" text-anchor="middle" fill="${SZARY}">różnica między PUM policzonym a prawdziwym (słupek: 10 punktów procentowych)</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}">${c.join('')}</svg>`;
}

if (plany.length) {
  s.nowy('Od uchwały do PUM');
  s.tytul('Od uchwały do PUM');
  s.tekst(
    'W praktyce nikt nie zna limitów z gotowego budynku. Bierze się je z planu miejscowego. Dlatego druga próba: bloki z Krakowa, przy których plan obowiązywał, zanim sprzedano pierwsze mieszkanie, a budynek się w nim mieści. Narzędzie znalazło uchwałę i zapis dla terenu, limity wzięto z tego zapisu, a PUM policzono bez wiedzy, co tam stoi.',
  );
  const lista = plany.map((p) => {
    const { dzialka, teren: _, uchwala: __, z: ___, dziennik: ____, od: _____, ...limity } = p;
    return { p, x: przypadek(dzialka, limity) };
  });
  /** Jaką część dopuszczonej intensywności wykorzystał prawdziwy budynek. */
  const wykorzystano = (l: (typeof lista)[number]) =>
    (l.x.blok.pz * l.x.blok.n) / l.x.dzialka.powierzchnia / (l.p.intensywnosc as number);
  const prawo = { wyrownaj: 'right' as const };
  s.tabela(
    [
      { szer: 40 },
      { szer: 23 },
      { szer: 11, ...prawo },
      { szer: 12, ...prawo },
      { szer: 12, ...prawo },
      { szer: 12, ...prawo },
      { szer: 14, ...prawo },
      { szer: 21, ...prawo },
      { szer: 21, kroj: 'polgruby', ...prawo },
      { szer: 18, ...prawo },
    ],
    lista.map((l) => [
      l.p.dzialka,
      l.p.teren,
      (l.p.intensywnosc as number).toLocaleString('pl-PL', { minimumFractionDigits: 1 }),
      l.p.zabudowa ? proc(l.p.zabudowa) : '–',
      proc(l.p.zielen as number),
      `${pl(l.p.wysokosc as number, 1)} m`,
      proc(wykorzystano(l)),
      `${pl(l.x.blok.pum)} m²`,
      `${pl(uzytkowa(l.x.w.powierzchnie))} m²`,
      znak(l.x.roznica),
    ]),
    ['Działka', 'Teren', 'Int.', 'Zab.', 'Ziel.', 'Wys.', 'Użyto', 'Stoi', 'Policzone', 'Różnica'],
    8.8,
  );
  s.tekst(
    'Limity z uchwał: int. – intensywność zabudowy, zab. – powierzchnia zabudowy, ziel. – powierzchnia biologicznie czynna, wys. – wysokość. Miejsca postojowe według uchwał: 1–1,3 na mieszkanie. Użyto – jaką część dopuszczonej intensywności ma prawdziwy budynek.',
    { r: 8.8, kolor: SZARY },
  );
  const pelne = lista.filter((l) => wykorzystano(l) >= 0.85);
  const typowa = kwantyl(
    pelne.map((l) => Math.abs(l.x.roznica)),
    0.5,
  );
  s.tekst(
    `Narzędzie liczy, na ile plan pozwala, a inwestor nie zawsze z tego korzysta. Tam, gdzie budynek ma co najmniej 85% dopuszczonej intensywności (${pelne.length} z ${lista.length} bloków), typowa różnica wynosi ${proc(typowa)}. Dwa największe przeszacowania to budynki, które wykorzystały tylko około połowy limitu.`,
  );
  const male = lista.filter((l) => l.p.dzialka.startsWith('126103_9.0049.'));
  const maksima = male.map((l) => l.x.wynik.warianty.find((v) => v.id === 'MAKS')?.powierzchnie.pum ?? 0);
  s.tekst(
    `Dwa małe bloki z obrębu 126103_9.0049 wyszły o ponad jedną trzecią za małe, bo mają cztery kondygnacje w 12 m wysokości. Zwykły wariant przyjmuje 3 m na kondygnację i mieści trzy. Wariant maksymalny mieści cztery i daje ${maksima.map((v) => pl(v)).join(' i ')} m².`,
  );
}

{
  s.nowy('Dokładność');
  s.tytul(`${wiersze.length} prawdziwe działki: jak często się myli`);
  s.tekst(
    `Tak samo jak na arkuszu 1 policzono ${wiersze.length} działki. Nie są wybrane: to wszystkie, które zostały z ${proba.blokow} bloków sprzedawanych od 2010 r., w których rejestry podają niemal każde mieszkanie. Odpadły te, których działki już nie ma w ewidencji (${proba.odpadly['działki nie ma już w ewidencji'] ?? 0}), które stoją na kilku działkach (${proba.odpadly['budynek stoi na kilku działkach'] ?? 0}) albo na terenie całego osiedla (${proba.odpadly['działka nie odpowiada jednej inwestycji'] ?? 0}), i te bez obrysu (${proba.odpadly['powiat nie udostępnia obrysu budynku'] ?? 0}). Najwięcej jest z Krakowa i Lublina, bo tam publiczne dane są najpełniejsze.`,
  );
  s.kafle([
    ['Typowa różnica', proc(kwantyl(bezwzgledne, 0.5), 1), 'połowa ma mniejszą'],
    ['Dwie trzecie działek', `do ${proc(kwantyl(bezwzgledne, 2 / 3))}`, 'w górę albo w dół'],
    ['W granicach 10%', proc(wGranicy(0.1)), 'działek'],
    ['W granicach 20%', proc(wGranicy(0.2)), 'działek'],
    ['Przesunięcie', znak(kwantyl(bledy, 0.5), 1), 'mediana różnic'],
  ]);
  s.y += s.svg(histogram(), POLE.x, POLE.w) + 4;
  s.tekst('Liczba działek w każdym przedziale różnicy. Wszystkie wyniki: nauka/porownanie.csv w repozytorium.', {
    r: 8.8,
    kolor: SZARY,
  });
  s.naglowek('Trzy inne działki: typowa i dwie chybione');
  const trzy = [
    [przypadek(POKAZANE.typowy), 'Typowa. Inny kształt budynku, podobna powierzchnia.'],
    [
      przypadek(POKAZANE.zaMalo),
      'Za mało. Prawdziwy blok stoi długą ścianą tuż przy granicy, czego narzędzie nie proponuje.',
    ],
    [
      przypadek(POKAZANE.zaDuzo),
      'Za dużo. W prawdziwym bloku mieszkania zajmują tylko połowę kondygnacji; reszty rejestr nie opisuje.',
    ],
  ] as const;
  const szer = (POLE.w - 24) / 3;
  const wys = 64 * MM;
  s.miejsce(wys + 62);
  const y = s.y;
  let koniec = y;
  for (const [i, [p, opis]] of trzy.entries()) {
    const x = POLE.x + i * (szer + 12);
    const b = ramka(p.dzialka.obrys.flat());
    const skala =
      [500, 750, 1000, 1250, 1500, 2000, 2500].find(
        (k) =>
          ((b.maxX - b.minX + 6) * 1000 * MM) / k <= (szer - 10) / 2 &&
          ((b.maxY - b.minY + 6) * 1000 * MM) / k <= wys - 14,
      ) ?? 3000;
    s.y = y;
    para(p, x, szer, wys, skala, 190);
    s.tekst(`${p.blok.dzialka}, ${p.blok.n} kond.`, { x, szer, r: 8.6, kroj: 'polgruby', po: 1 });
    s.tekst(`${pl(p.blok.pum)} m² stoi, ${pl(uzytkowa(p.w.powierzchnie))} m² policzone (${znak(p.roznica)}). ${opis}`, {
      x,
      szer,
      r: 8.4,
      kolor: SZARY,
      po: 0,
    });
    koniec = Math.max(koniec, s.y);
  }
  s.y = koniec + 12;
  s.tekst('Co z tego wynika', { r: 12.5, kroj: 'polgruby', po: 4 });
  s.tekst(
    `Policzone PUM traktuj jak środek przedziału, a nie obietnicę: w dwóch trzecich przypadków wynik różnił się od prawdziwego najwyżej o ${proc(kwantyl(bezwzgledne, 2 / 3))}. To wystarcza, żeby odrzucić złą działkę i wiedzieć, o co pytać przed zakupem. Nie zastępuje koncepcji architekta. ${SPRAWDZ}`,
    { po: 5 },
  );
  s.tekst(
    'Dane: ewidencja gruntów i budynków oraz Rejestr Cen Nieruchomości (GUGiK, starostwa), uchwały z BIP Miasta Krakowa, stan na 23.12.2026. Powtórz to sam: npm run porownanie i npm run przyklad.',
    { r: 8.8, kolor: SZARY },
  );
}
s.zamknij();
doc.end();
writeFileSync('przyklad.pdf', await gotowe);
console.log(
  `przyklad.pdf: ${wiersze.length} działek, typowa różnica ${proc(kwantyl(bezwzgledne, 0.5), 1)}, w granicach 20%: ${proc(wGranicy(0.2))}; budynki na rysunku ${pl(pole(glowny.stoi))} m²`,
);
