import { PNG } from 'pngjs';
import type { Analiza } from '../analiza.js';
import type { StanPlanistyczny } from '../data/plany.js';
import type { Transakcja } from '../data/transakcje.js';
import { POZA_ZASIEGIEM, type Zagrozenie } from '../data/zagrozenia.js';
import { CYTAT_O_CENIE, przedzialCeny } from '../engine/cena.js';
import { uzytkowa } from '../engine/pum.js';
import { czyDomy, RODZAJE } from '../engine/rodzaje.js';
import type { Wariant } from '../engine/typy.js';
import { WZORCE } from '../engine/wzorce.js';
import type { Prostokat } from '../geo/geometria.js';
import { ramka } from '../geo/geometria.js';
import { AKTY, STAN_PRAWNY } from '../law/zrodla.js';
import { dokladnosc, opisCzasuPozwolenia, opisPlanu } from '../tools/tekst.js';
import { WERSJA } from '../zasoby.js';
import { aksonometria } from './aksonometria.js';
import {
  Arkusze,
  BURSZTYN,
  bezWiszacych,
  CZERWIEN,
  dataPl,
  LINIA,
  MM,
  nowyDokument,
  POLE,
  pl,
  proc,
  SZARY,
  TUSZ,
  ZIELEN,
} from './arkusze.js';
import { rzutAnalizy } from './rzut.js';
import type { Scena } from './scena.js';

/** Raport jako zestaw arkuszy A4 z ramką i tabelką rysunkową. Plan zagospodarowania jest w prawdziwej skali. */
export interface DanePdf {
  a: Analiza;
  scena: Scena;
  plan: StanPlanistyczny;
  zagrozenia: Zagrozenie[];
  /** Rysunek planu miejscowego z obrysem działki. */
  rysunekPlanu?: PNG;
  /** Podsumowanie napisane dla klienta; gdy go nie ma, pierwszą stronę wypełniają fakty z analizy. */
  wniosek?: string;
  /** Transakcje do przedziału ceny; dołączane tylko na prośbę. */
  transakcje?: { lista: Transakcja[]; odDaty: string; promien: number };
  zastrzezenie: string;
  data: Date;
}

const SKALE = [200, 250, 500, 1000, 1500, 2000, 2500, 5000, 10_000];

export async function raportPdf(d: DanePdf): Promise<Buffer> {
  const { a } = d;
  const { doc, gotowe } = await nowyDokument({
    tytul: `Analiza działki ${a.teren.nazwa}`,
    temat: 'Chłonność, plan, zagrożenia i koncepcja zagospodarowania',
    data: d.data,
  });
  const s = new Arkusze(doc, { dzialka: a.teren.nazwa, analiza: ['Analiza', a.id], data: dataPl(d.data) });
  streszczenie(s, d);
  const w = a.wynik.warianty[0];
  if (w) {
    zagospodarowanie(s, d, w);
    warianty(s, d);
    skadLiczba(s, d, w);
  }
  plan(s, d);
  zagrozenia(s, d);
  przedZakupem(s, d);
  zrodla(s, d);
  s.zamknij();
  doc.end();
  return gotowe;
}

/** Główna powierzchnia wariantu: PUM, powierzchnia domów albo najmu. */
const glowna = (a: Analiza, w: Wariant) =>
  RODZAJE[a.wynik.zabudowa].mieszkalny ? w.powierzchnie.pum : w.powierzchnie.uslugi;

function streszczenie(s: Arkusze, d: DanePdf): void {
  const { a, scena } = d;
  const t = a.teren;
  const e = t.ewid[0];
  const w = a.wynik.warianty[0];
  s.nowy('Podsumowanie');
  s.tekst(t.ewid.length > 1 ? `Teren z ${t.ewid.length} działek` : `Działka ${t.nazwa}`, {
    r: 27,
    kroj: 'waski',
    po: 1,
  });
  const gdzie = e ? `${e.gmina}, obręb ${e.obreb}, powiat ${e.powiat}, woj. ${e.wojewodztwo}. ` : '';
  s.tekst(`${t.ewid.length > 1 ? `${t.nazwa}. ` : ''}${gdzie}Powierzchnia ${pl(a.wynik.dzialka.powierzchnia)} m².`, {
    kolor: SZARY,
    po: 8,
  });
  const fakty = najwazniejsze(d);
  // Gdy nic nowego się nie mieści, a coś stoi, na okładce jest stan dzisiejszy.
  if (scena.warianty.length) {
    // Obraz dostaje tyle miejsca, ile zostaje po tekście: streszczenie ma się zmieścić na jednej stronie.
    const tresc = d.wniosek
      ? d.wniosek.split(/\n+/).reduce((h, x) => h + s.wysokosc(x, { szer: POLE.w, r: 10.6 }) + 5, 0)
      : fakty.reduce((h, [, v]) => h + s.wysokosc(v, { szer: (POLE.w * 100) / 126 - 12, r: 9.8 }) + 10, 0);
    const wolne = Math.max(190, POLE.dol - s.y - tresc - 138);
    const obraz = aksonometria(scena, 0, { szerokosc: 1000 });
    const [, W = 1, H = 1] = (obraz.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? []).map(Number);
    const szer = Math.min(POLE.w, (wolne * W) / H);
    const h = s.svg(obraz, POLE.x + (POLE.w - szer) / 2, szer);
    s.y += h + 6;
    if (w) s.kafle(kafleWariantu(a, w));
  }
  if (d.wniosek) {
    s.naglowek('Wniosek');
    for (const x of d.wniosek.split(/\n+/)) if (x.trim()) s.tekst(x.trim(), { r: 10.6 });
  } else {
    s.naglowek('Najważniejsze');
    s.tabela(
      [{ szer: 26, kroj: 'polgruby' }, { szer: 100 }],
      fakty.map(([k, v]) => [k, v]),
      undefined,
      9.8,
    );
  }
  s.tekst(d.zastrzezenie, { r: 8.8, kolor: SZARY, po: 0 });
}

function kafleWariantu(a: Analiza, w: Wariant): [string, string, string][] {
  const r = RODZAJE[a.wynik.zabudowa];
  const m = w.stanowiska;
  return [
    [r.skrot, `${pl(glowna(a, w))} m²`, `z ${pl(w.powierzchnie.calkowita)} m² całkowitej`],
    r.mieszkalny
      ? [
          czyDomy(a.wynik.zabudowa) ? 'Domy' : 'Mieszkania',
          `${czyDomy(a.wynik.zabudowa) ? '' : 'ok. '}${pl(w.mieszkania)}`,
          '',
        ]
      : ['Budynki', pl(w.bryly.length), `zabudowa ${proc(w.udzialZabudowy)}`],
    [
      'Kondygnacje',
      pl(w.bryly[0]?.kondygnacje ?? 0),
      `${pl(w.bryly[0]?.wysokosc ?? 0, 1)} m${w.bryly[0]?.dach?.poddasze ? ', z poddaszem' : ''}`,
    ],
    [
      'Miejsca postojowe',
      pl(m.podziemne || m.naziemne),
      m.podziemne ? `garaż, ${w.teren.garaz?.poziomy ?? 1} poz.` : 'na terenie',
    ],
    ['Zieleń', proc(w.zielen), ''],
    ['Intensywność', pl(w.intensywnosc, 2), ''],
  ];
}

/** Pierwsza strona bez wniosku od asystenta: same fakty z analizy, każdy w jednym zdaniu. */
function najwazniejsze(d: DanePdf): [string, string][] {
  const { a, plan: p, zagrozenia: z } = d;
  const [w] = a.wynik.warianty;
  const maks = a.wynik.warianty.find((x) => x.id === 'MAKS');
  const r = RODZAJE[a.wynik.zabudowa];
  const grozne = z.filter((x) => x.poziom === 'stop');
  const uwagi = z.filter((x) => x.poziom === 'uwaga');
  const wiersze: [string, string][] = [['Plan', opisPlanu(p).split('\n').slice(0, 2).join(' ')]];
  const zastane = d.scena.zastane;
  if (zastane?.length)
    wiersze.push([
      'Co już stoi',
      zastane.map((x) => `${x.charAt(0).toUpperCase()}${x.slice(1)}${/[.!]$/.test(x) ? '' : '.'}`).join(' '),
    ]);
  if (w) {
    wiersze.push([
      'Co się zmieści',
      `${r.powierzchnia} ${pl(glowna(a, w))} m²${r.mieszkalny ? ` (${czyDomy(a.wynik.zabudowa) ? `domów: ${w.mieszkania}` : `ok. ${w.mieszkania} mieszkań`})` : ''}. Więcej nie pozwala zbudować: ${w.ogranicza}.`,
    ]);
    if (maks)
      wiersze.push([
        'Najwięcej, jak się da',
        `${pl(glowna(a, maks))} m² (+${proc(glowna(a, maks) / glowna(a, w) - 1)}), gdy każdy przepis wykorzysta się do końca. Jak i za jaką cenę: arkusz „Warianty”.`,
      ]);
  } else wiersze.push(['Co się zmieści', a.wynik.uwagi.at(-1) ?? 'Nic przy podanych limitach.']);
  wiersze.push([
    'Zagrożenia',
    grozne.length
      ? `Blokujące: ${grozne.map((x) => x.nazwa.toLowerCase()).join(', ')}.${uwagi.length ? ` Do sprawdzenia: ${uwagi.map((x) => x.nazwa.toLowerCase()).join(', ')}.` : ''}`
      : uwagi.length
        ? `Nic, co z góry blokuje budowę. Do sprawdzenia: ${uwagi.map((x) => x.nazwa.toLowerCase()).join(', ')}.`
        : 'W sprawdzonych rejestrach nic nie znaleziono.',
  ]);
  wiersze.push(['Czas', opisCzasuPozwolenia(a.teren.ewid[0]?.id)]);
  return wiersze;
}

function zagospodarowanie(s: Arkusze, d: DanePdf, w: Wariant): void {
  const { a } = d;
  const dz = a.wynik.dzialka;
  const b = ramka(dz.obrys.flat());
  // Najmniejsza skala z szeregu, przy której działka z 6 m otoczenia mieści się na arkuszu.
  const wysokosc = POLE.dol - POLE.y - 96;
  const naPapierze = (m: number, skala: number) => (m * 1000 * MM) / skala;
  const skala =
    SKALE.find(
      (k) => naPapierze(b.maxX - b.minX + 12, k) <= POLE.w && naPapierze(b.maxY - b.minY + 12, k) <= wysokosc,
    ) ?? 20_000;
  const metry = (pt: number) => (pt * skala) / 1000 / MM;
  const [sx, sy] = [(b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2];
  const wys = Math.min(wysokosc, naPapierze(b.maxY - b.minY + 40, skala));
  const okno: Prostokat = {
    minX: sx - metry(POLE.w) / 2,
    maxX: sx + metry(POLE.w) / 2,
    minY: sy - metry(wys) / 2,
    maxY: sy + metry(wys) / 2,
  };
  s.nowy('Zagospodarowanie terenu', `1:${skala}`);
  s.tytul(`Zagospodarowanie terenu, ${w.nazwa.toLowerCase()}`);
  const rysunek = rzutAnalizy(a, 0, { wariant: w, szerokosc: Math.round(POLE.w / 0.7), okno });
  s.y += s.svg(rysunek, POLE.x, POLE.w) + 7;
  s.tekst(
    `Rysunek w skali 1:${skala} przy druku na A4 bez dopasowania do strony. Wymiary w metrach. Układ jest policzony: zachowuje odległości z warunków technicznych, a miejsca postojowe, dojazd i plac zabaw mają swoje miejsce na terenie. Podkład: ewidencja gruntów (GUGiK), drogi i budynki © współtwórcy OpenStreetMap.`,
    { r: 8.6, kolor: SZARY },
  );
}

function warianty(s: Arkusze, d: DanePdf): void {
  const { a, scena } = d;
  const w = a.wynik.warianty;
  const r = RODZAJE[a.wynik.zabudowa];
  s.nowy('Warianty');
  s.tytul(w.length > 1 ? 'Porównanie wariantów' : 'Koncepcja w liczbach');
  if (w.length > 1) {
    const kolumn = Math.min(w.length, w.length === 4 ? 2 : 3);
    const szer = (POLE.w - (kolumn - 1) * 12) / kolumn;
    for (let i = 0; i < w.length; i += kolumn) {
      const rzad = w.slice(i, i + kolumn);
      const rysunki = rzad.map((_, k) => aksonometria(scena, i + k, { szerokosc: 640, margines: 8 }));
      const wys = Math.max(
        ...rysunki.map((x) => {
          const [, W, H] = (x.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? []).map(Number) as [number, number, number];
          return (szer * H) / W;
        }),
      );
      s.miejsce(wys + 16);
      const y = s.y;
      rysunki.forEach((x, k) => {
        s.y = y;
        s.svg(x, POLE.x + k * (szer + 12), szer);
        s.y = y + wys + 2;
        s.kroj('polgruby', 9.2);
        s.doc.text(`${rzad[k]?.id} ${rzad[k]?.nazwa}`, POLE.x + k * (szer + 12), s.y, {
          width: szer,
          lineBreak: false,
        });
      });
      s.y = y + wys + 18;
    }
  }
  const wiersz = (n: string, f: (x: Wariant) => string) => [n, ...w.map(f)];
  s.tabela(
    [{ szer: 44 }, ...w.map(() => ({ szer: 34, wyrownaj: 'right' as const }))],
    [
      wiersz(r.skrot, (x) => `${pl(glowna(a, x))} m²`),
      ...(r.mieszkalny ? [wiersz(czyDomy(a.wynik.zabudowa) ? 'Domy' : 'Mieszkania', (x) => pl(x.mieszkania))] : []),
      wiersz('Budynki × kondygnacje', (x) => `${x.bryly.length} × ${x.bryly[0]?.kondygnacje}`),
      ...(w.some((x) => x.bryly[0]?.dach)
        ? [
            wiersz('Dach', (x) => {
              const d = x.bryly[0]?.dach;
              return d ? `${pl(d.kat)}°, okap ${pl(d.okap, 1)} m` : 'płaski';
            }),
          ]
        : []),
      wiersz('Powierzchnia całkowita', (x) => `${pl(x.powierzchnie.calkowita)} m²`),
      wiersz('Powierzchnia zabudowy', (x) => `${pl(x.powierzchnie.zabudowy)} m² (${proc(x.udzialZabudowy)})`),
      wiersz('Zieleń', (x) => proc(x.zielen)),
      wiersz('Miejsca postojowe', (x) =>
        x.stanowiska.podziemne ? `${x.stanowiska.podziemne} w garażu` : `${x.stanowiska.naziemne} na terenie`,
      ),
      wiersz('Co ogranicza', (x) => x.ogranicza),
    ],
    ['', ...w.map((x) => x.id)],
  );
  if (a.wynik.dzwignie.length) {
    s.naglowek('Co dałoby więcej powierzchni');
    s.tabela(
      [{ szer: 100 }, { szer: 30, wyrownaj: 'right', kroj: 'polgruby' }],
      a.wynik.dzwignie.map((x) => [`${x.zmiana.charAt(0).toUpperCase()}${x.zmiana.slice(1)}`, `+${pl(x.pum)} m²`]),
    );
  }
  const maks = w.find((x) => x.chwyty?.length);
  if (maks?.chwyty) {
    s.naglowek('Z czego bierze się wariant maksymalny');
    s.tabela(
      [{ szer: 60 }, { szer: 58 }, { szer: 38 }],
      maks.chwyty.map((c) => [`${c.co.charAt(0).toUpperCase()}${c.co.slice(1)}`, c.haczyk, c.podstawa]),
      ['Sposób', 'Co się za to płaci', 'Podstawa'],
      9,
    );
  }
}

function skadLiczba(s: Arkusze, d: DanePdf, w: Wariant): void {
  const { a } = d;
  const p = w.powierzchnie;
  const r = RODZAJE[a.wynik.zabudowa];
  s.nowy('Obliczenia');
  s.tytul(`Skąd się bierze ${pl(glowna(a, w))} m²`);
  const minus = (n: string, v: number): string[][] => (v > 0.5 ? [[n, `−${pl(v)} m²`]] : []);
  s.tabela(
    [{ szer: 100 }, { szer: 30, wyrownaj: 'right' }],
    [
      ['Powierzchnia całkowita nadziemna, po obrysie budynków', `${pl(p.calkowita)} m²`],
      ...minus('Ściany zewnętrzne z ociepleniem', p.scianyZewnetrzne),
      ...minus(czyDomy(a.wynik.zabudowa) ? 'Schody' : 'Klatki schodowe, windy, wejścia', p.komunikacja),
      ...minus('Rowerownia i pomieszczenia techniczne', p.pomocnicze),
      ...minus('Poddasze pod niskimi skosami (poniżej 1,40 m w całości, do 2,20 m w połowie)', p.skosy),
      ...minus('Ściany wewnętrzne i szachty', p.przegrody),
      ...(r.mieszkalny ? minus('Lokale usługowe na parterze', p.uslugi) : []),
      [
        `${r.skrot} (${proc(uzytkowa(p) / p.calkowita)} powierzchni całkowitej to powierzchnia użytkowa)`,
        `${pl(glowna(a, w))} m²`,
      ],
    ],
    undefined,
    10,
    true,
  );
  s.tekst(dokladnosc(a.wynik.zabudowa));
  s.tekst(
    `Parametry modelu nie są zgadnięte. Dopasowano je do rejestrów publicznych: ${pl(WZORCE.zrodla.transakcje)} transakcji, ${pl(WZORCE.zrodla.budynki)} obrysów budynków i ${pl(WZORCE.zrodla.budynkiWProbie)} bloków, w których znana jest powierzchnia niemal każdego mieszkania.`,
    { kolor: SZARY, r: 9.2 },
  );
  s.naglowek('Sprawdzone warunki');
  s.tabela(
    [
      {
        szer: 24,
        kroj: 'polgruby',
        kolor: (t) => (t === 'niespełnione' ? CZERWIEN : t === 'uwaga' ? BURSZTYN : ZIELEN),
      },
      { szer: 36 },
      { szer: 70 },
      { szer: 38 },
    ],
    w.kontrole.map((k) => [k.status, k.nazwa, k.opis, k.podstawa]),
    ['Ocena', 'Warunek', 'Wynik', 'Podstawa'],
    9,
  );
}

function plan(s: Arkusze, d: DanePdf): void {
  const { a, rysunekPlanu } = d;
  s.nowy('Plan i limity');
  s.tytul('Co wolno tu zbudować');
  for (const x of opisPlanu(d.plan).split('\n')) s.tekst(x);
  if (rysunekPlanu) {
    const k = Math.min(POLE.w / rysunekPlanu.width, 300 / rysunekPlanu.height);
    const [w, h] = [rysunekPlanu.width * k, rysunekPlanu.height * k];
    s.miejsce(h + 26);
    s.doc.image(PNG.sync.write(rysunekPlanu), POLE.x, s.y, { width: w, height: h });
    s.doc.rect(POLE.x, s.y, w, h).lineWidth(0.6).strokeColor(LINIA).stroke();
    s.y += h + 4;
    s.tekst('Rysunek planu miejscowego (Krajowa Integracja MPZP, GUGiK). Działka w czerwonym obrysie, północ u góry.', {
      r: 8.6,
      kolor: SZARY,
    });
  }
  s.naglowek('Limity przyjęte do obliczeń');
  s.tabela(
    [{ szer: 52 }, { szer: 86 }, { szer: 24, kolor: (t) => (t === 'założenie' ? BURSZTYN : TUSZ) }],
    a.wynik.parametry.map((p) => [p.nazwa, p.tekst, p.pochodzenie]),
    ['Parametr', 'Wartość', 'Skąd'],
  );
  if (a.zrodloLimitow) s.tekst(`Źródło limitów: ${a.zrodloLimitow}.`, { r: 9.2, kolor: SZARY });
  for (const u of [...a.wynik.uwagi, ...a.teren.uwagi]) s.tekst(`• ${u}`, { r: 9.2, po: 3 });
}

const ZNAK = { stop: 'STOP', uwaga: 'Uwaga', 'brak danych': 'Brak danych', ok: 'Czysto' } as const;

function zagrozenia(s: Arkusze, d: DanePdf): void {
  const problemy = d.zagrozenia.filter((z) => z.poziom !== 'ok');
  const czyste = d.zagrozenia.filter((z) => z.poziom === 'ok');
  s.nowy('Zagrożenia');
  s.tytul('Zagrożenia i ograniczenia');
  const duza = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);
  if (problemy.length)
    s.tabela(
      [
        { szer: 24, kroj: 'polgruby', kolor: (t) => (t === 'STOP' ? CZERWIEN : t === 'Uwaga' ? BURSZTYN : SZARY) },
        { szer: 34, kroj: 'polgruby' },
        { szer: 108 },
      ],
      problemy.map((z) => [
        ZNAK[z.poziom],
        z.nazwa,
        [
          `${duza(z.fakt)}.`,
          z.skutek && `${duza(z.skutek)}.`,
          z.zrob && `Zrób: ${z.zrob}.`,
          z.zrodlo && `Źródło: ${z.zrodlo}.`,
        ]
          .filter(Boolean)
          .join(' ')
          .replaceAll('..', '.'),
      ]),
      ['Ocena', 'Temat', 'Co wiadomo i co z tego wynika'],
      9.2,
    );
  if (czyste.length) {
    s.naglowek('Sprawdzone, bez uwag');
    s.tabela(
      [{ szer: 40 }, { szer: 86 }, { szer: 40, kolor: () => SZARY }],
      czyste.map((z) => [z.nazwa, z.fakt, z.zrodlo]),
      undefined,
      8.8,
    );
  }
}

function przedZakupem(s: Arkusze, d: DanePdf): void {
  s.nowy('Przed zakupem');
  s.tytul('Zanim podpiszesz umowę');
  const lista = (punkty: string[]) => {
    for (const p of punkty) {
      const t = bezWiszacych(p);
      const o = { szer: POLE.w - 20, r: 9.8 };
      const h = s.wysokosc(t, o);
      s.miejsce(h + 6);
      s.doc
        .rect(POLE.x, s.y + 1.5, 8.5, 8.5)
        .lineWidth(0.9)
        .strokeColor(TUSZ, 1)
        .stroke();
      s.tekst(p, { ...o, x: POLE.x + 20, po: 6 });
    }
  };
  lista([
    ...d.zagrozenia.filter((z) => z.poziom !== 'ok' && z.zrob).map((z) => `${z.nazwa}: ${z.zrob}`),
    'W umowie przedwstępnej zapisz warunek: uzyskanie decyzji lub zaświadczenia, od którego zależy budowa',
  ]);
  s.naglowek('Tego nie ma w rejestrach online, więc sprawdź osobno');
  lista(POZA_ZASIEGIEM.map((x) => x.charAt(0).toUpperCase() + x.slice(1)));
  if (d.transakcje) cena(s, d, d.transakcje);
}

function cena(s: Arkusze, d: DanePdf, t: NonNullable<DanePdf['transakcje']>): void {
  const A = d.a.wynik.dzialka.powierzchnia;
  const p = przedzialCeny(t.lista, A);
  if (p) s.nowy('Szacunek ceny');
  else s.y += 14;
  s.tytul('Cena: bardzo, bardzo orientacyjnie');
  if (p) {
    s.tekst(`${pl(p.calosc.dolny)} – ${pl(p.calosc.gorny)} zł`, { r: 24, kroj: 'waski', po: 2 });
    s.tekst(
      `Środkowa połowa cen z ${p.ile} transakcji podobnej wielkości: ${pl(p.zaMetr.dolny)}–${pl(p.zaMetr.gorny)} zł/m², mediana ${pl(p.zaMetr.srodek)} zł/m². Promień ${pl(t.promien)} m, od ${t.odDaty}.`,
    );
  } else
    s.tekst(
      `W promieniu ${pl(t.promien)} m od ${t.odDaty} jest za mało podobnych transakcji, żeby podać uczciwy przedział.`,
    );
  s.tekst(CYTAT_O_CENIE, { r: 11.5, kroj: 'sredni', po: 8 });
  s.tekst(
    'Ten przedział nie uwzględnia planu, kształtu, uzbrojenia ani dojazdu, więc nie zastępuje wyceny rzeczoznawcy majątkowego.',
    { kolor: SZARY, r: 9.2 },
  );
  if (t.lista.length) {
    s.naglowek('Transakcje w okolicy');
    s.tabela(
      [
        { szer: 24 },
        { szer: 20, wyrownaj: 'right' },
        { szer: 28, wyrownaj: 'right' },
        { szer: 18, wyrownaj: 'right' },
        { szer: 22, wyrownaj: 'right' },
        { szer: 62 },
      ],
      t.lista
        .slice(0, 22)
        .map((x) => [x.data, pl(x.powierzchnia), pl(x.cena), pl(x.zaMetr), `${pl(x.odleglosc)} m`, x.opis]),
      ['Data', 'm²', 'Cena [zł]', 'zł/m²', 'Odległość', 'Opis'],
      8.8,
    );
    s.tekst('Rejestr Cen Nieruchomości, ceny z aktów notarialnych.', { r: 8.6, kolor: SZARY });
  }
}

function zrodla(s: Arkusze, d: DanePdf): void {
  s.nowy('Źródła');
  s.tytul('Podstawy i źródła');
  s.tekst(
    `Stan prawny sprawdzony w Dzienniku Ustaw ${new Date(STAN_PRAWNY).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' })}.`,
  );
  s.tabela(
    [{ szer: 40, kroj: 'polgruby' }, { szer: 126 }],
    Object.values(AKTY).map((x) => [x.dziennik, x.tytul]),
    undefined,
    8.8,
  );
  s.naglowek('Dane');
  s.tekst(
    'Główny Urząd Geodezji i Kartografii (działki, ewidencja, BDOT10k, Rejestr Cen Nieruchomości, plany), Rejestr Urbanistyczny, Główny Urząd Nadzoru Budowlanego (rejestr pozwoleń), Wody Polskie, Państwowy Instytut Geologiczny, Generalna Dyrekcja Ochrony Środowiska, Narodowy Instytut Dziedzictwa, © współtwórcy OpenStreetMap (ODbL).',
  );
  s.naglowek('O dokumencie');
  s.tekst(d.zastrzezenie);
  s.tekst(`Działkowiec ${WERSJA}, otwarte oprogramowanie na licencji MIT: github.com/wisniabobo/dzialkowiec-mcp`, {
    r: 9.2,
    kolor: SZARY,
    link: 'https://github.com/wisniabobo/dzialkowiec-mcp',
  });
}
