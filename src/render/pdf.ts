import PDFDocument from 'pdfkit';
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
import { WERSJA, zasob } from '../zasoby.js';
import { aksonometria } from './aksonometria.js';
import { rysujRzut } from './rzut.js';
import type { Scena } from './scena.js';
import { rysujSvg } from './svgDoPdf.js';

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

type Pdf = InstanceType<typeof PDFDocument>;
const MM = 72 / 25.4;
const A4 = { w: 595.28, h: 841.89 };
const RAMKA = { x: 20 * MM, y: 8 * MM, w: A4.w - 28 * MM, h: A4.h - 16 * MM };
const TABELKA = 13 * MM;
const POLE = {
  x: RAMKA.x + 6 * MM,
  y: RAMKA.y + 8 * MM,
  w: RAMKA.w - 12 * MM,
  dol: RAMKA.y + RAMKA.h - TABELKA - 5 * MM,
};
const TUSZ = '#15191c';
const SZARY = '#56616a';
const LINIA = '#c9d0d6';
const CZERWIEN = '#c0192a';
const ZIELEN = '#35702a';
const BURSZTYN = '#8f5600';
const SKALE = [200, 250, 500, 1000, 1500, 2000, 2500, 5000, 10_000];

const pl = (v: number, m = 0) =>
  v.toLocaleString('pl-PL', { maximumFractionDigits: m, useGrouping: 'always' }).replace(/\s/g, '\u00a0');
const proc = (v: number, m = 0) => `${pl(v * 100, m)}%`;
/** Krótkie słowa („z”, „na”) nie mogą zostać na końcu wiersza. */
const bezWiszacych = (t: string) =>
  t.replace(/(^|[\s(„])([aiouwzAIOUWZ]|na|do|od|we|ze|po|nr|§|m²|ok\.|art\.|poz\.|ust\.|pkt) /g, '$1$2\u00a0');

type Kroj = 'zwykly' | 'sredni' | 'polgruby' | 'waski';
interface OpcjeTekstu {
  x?: number;
  szer?: number;
  r?: number;
  kolor?: string;
  kroj?: Kroj;
  po?: number;
  wyrownaj?: 'left' | 'right' | 'center';
  link?: string;
}
interface Kolumna {
  szer: number;
  wyrownaj?: 'left' | 'right';
  kroj?: Kroj;
  kolor?: (t: string) => string;
}

class Arkusze {
  y = 0;
  private strony: { tytul: string; skala: string }[] = [];
  constructor(
    readonly doc: Pdf,
    private opis: { dzialka: string; analiza: string; data: string },
  ) {}

  nowy(tytul: string, skala = ''): void {
    this.doc.addPage({ size: 'A4', margin: 0 });
    this.strony.push({ tytul, skala });
    this.y = POLE.y;
  }
  /** Gdy `h` się nie mieści, zaczyna kolejny arkusz o tym samym tytule. */
  miejsce(h: number): void {
    if (this.y + h <= POLE.dol) return;
    const o = this.strony.at(-1);
    this.nowy(o?.tytul.replace(/ \(cd\.\)$/, '').concat(' (cd.)') ?? '');
  }
  kroj(k: Kroj, r: number, kolor = TUSZ): void {
    this.doc.font(k).fontSize(r).fillColor(kolor, 1);
  }
  wysokosc(t: string, o: OpcjeTekstu = {}): number {
    this.kroj(o.kroj ?? 'zwykly', o.r ?? 10);
    return this.doc.heightOfString(t, { width: o.szer ?? POLE.w, lineGap: 1.6 });
  }
  tekst(t: string, o: OpcjeTekstu = {}): void {
    const czysty = bezWiszacych(t);
    const h = this.wysokosc(czysty, o);
    this.miejsce(Math.min(h, 60));
    this.kroj(o.kroj ?? 'zwykly', o.r ?? 10, o.kolor);
    this.doc.text(czysty, o.x ?? POLE.x, this.y, {
      width: o.szer ?? POLE.w,
      lineGap: 1.6,
      align: o.wyrownaj ?? 'left',
      ...(o.link ? { link: o.link, underline: false } : {}),
    });
    this.y += h + (o.po ?? 6);
  }
  tytul(t: string): void {
    this.miejsce(60);
    this.tekst(t, { r: 21, kroj: 'waski', po: 8 });
  }
  naglowek(t: string): void {
    this.miejsce(130);
    this.y += 6;
    this.tekst(t, { r: 12.5, kroj: 'polgruby', po: 4 });
  }
  linia(y = this.y, kolor = LINIA, gr = 0.6): void {
    this.doc
      .undash()
      .lineWidth(gr)
      .strokeColor(kolor, 1)
      .moveTo(POLE.x, y)
      .lineTo(POLE.x + POLE.w, y)
      .stroke();
  }
  /** `podsumowanie`: ostatni wiersz to wynik, więc jest półgruby. */
  tabela(kolumny: Kolumna[], wiersze: string[][], naglowki?: string[], r = 9.4, podsumowanie = false): void {
    const suma = kolumny.reduce((s, k) => s + k.szer, 0);
    const szer = kolumny.map((k) => (k.szer / suma) * POLE.w);
    const wiersz = (w: string[], gruby = false, suma = false) => {
      const czyste = w.map(bezWiszacych);
      const opcje = (i: number): OpcjeTekstu => ({
        szer: (szer[i] as number) - 10,
        r,
        kroj: gruby || suma ? 'polgruby' : (kolumny[i]?.kroj ?? 'zwykly'),
      });
      const h = Math.max(...czyste.map((t, i) => this.wysokosc(t, opcje(i)))) + 7;
      this.miejsce(h);
      this.linia(this.y, gruby ? '#fff' : LINIA);
      let x = POLE.x;
      czyste.forEach((t, i) => {
        const o = opcje(i);
        this.kroj(o.kroj ?? 'zwykly', r, gruby ? TUSZ : (kolumny[i]?.kolor?.(t) ?? TUSZ));
        this.doc.text(t, x, this.y + 4, { width: o.szer, lineGap: 1.6, align: kolumny[i]?.wyrownaj ?? 'left' });
        x += szer[i] as number;
      });
      this.y += h;
      if (gruby) this.linia(this.y, TUSZ, 0.9);
    };
    // Nagłówek bez choćby dwóch wierszy pod spodem nie może zostać na dole arkusza.
    if (naglowki) this.miejsce(95);
    if (naglowki) wiersz(naglowki, true);
    for (const [i, w] of wiersze.entries()) wiersz(w, false, podsumowanie && i === wiersze.length - 1);
    this.linia();
    this.y += 8;
  }
  kafle(k: [string, string, string][]): void {
    const w = POLE.w / k.length;
    const h = 47;
    this.miejsce(h);
    this.linia(this.y, TUSZ, 0.9);
    k.forEach(([nazwa, wartosc, uwaga], i) => {
      const x = POLE.x + i * w;
      if (i)
        this.doc
          .moveTo(x, this.y)
          .lineTo(x, this.y + h)
          .lineWidth(0.6)
          .strokeColor(LINIA)
          .stroke();
      const o = { width: w - 12, lineBreak: false, ellipsis: true };
      this.kroj('zwykly', 8, SZARY);
      this.doc.text(nazwa, x + (i ? 7 : 0), this.y + 6, o);
      this.kroj('waski', 17.5);
      this.doc.text(wartosc, x + (i ? 7 : 0), this.y + 15.5, o);
      this.kroj('zwykly', 7.6, SZARY);
      this.doc.text(uwaga, x + (i ? 7 : 0), this.y + 35.5, o);
    });
    this.y += h;
    this.linia(this.y, TUSZ, 0.9);
    this.y += 11;
  }
  svg(rysunek: string, x: number, szer: number): number {
    const [, w, h] = (rysunek.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? []).map(Number) as [number, number, number];
    const k = szer / w;
    this.doc
      .save()
      .rect(x, this.y, szer, h * k)
      .clip();
    rysujSvg(this.doc, rysunek, x, this.y, k, { zwykly: 'zwykly', polgruby: 'polgruby' });
    this.doc.restore();
    return h * k;
  }

  /** Ramka i tabelka rysunkowa trafiają na arkusze na końcu, gdy znana jest ich liczba. */
  zamknij(): void {
    const { doc, opis } = this;
    const ile = this.strony.length;
    this.strony.forEach((s, i) => {
      doc.switchToPage(i);
      doc.undash().lineWidth(1.1).strokeColor(TUSZ, 1).rect(RAMKA.x, RAMKA.y, RAMKA.w, RAMKA.h).stroke();
      const y = RAMKA.y + RAMKA.h - TABELKA;
      doc
        .moveTo(RAMKA.x, y)
        .lineTo(RAMKA.x + RAMKA.w, y)
        .stroke();
      const pola: [string, string, number][] = [
        ['Działka', opis.dzialka, 0.36],
        ['Arkusz', s.tytul, 0.27],
        ['Skala', s.skala || '–', 0.09],
        ['Data', opis.data, 0.13],
        ['Analiza', opis.analiza, 0.08],
        ['Nr', `${i + 1}/${ile}`, 0.07],
      ];
      let x = RAMKA.x;
      for (const [j, [nazwa, wartosc, udzial]] of pola.entries()) {
        const w = udzial * RAMKA.w;
        if (j)
          doc
            .lineWidth(0.6)
            .moveTo(x, y)
            .lineTo(x, y + TABELKA)
            .stroke();
        doc
          .font('zwykly')
          .fontSize(6.6)
          .fillColor(SZARY, 1)
          .text(nazwa, x + 5, y + 5, { lineBreak: false });
        doc.font('polgruby').fontSize(9).fillColor(TUSZ, 1);
        let t = wartosc;
        while (doc.widthOfString(t) > w - 9 && t.length > 4) t = `${t.slice(0, -2).trimEnd()}…`;
        doc.text(t, x + 5, y + 16, { lineBreak: false });
        x += w;
      }
    });
  }
}

export async function raportPdf(d: DanePdf): Promise<Buffer> {
  const [zwykly, sredni, polgruby, waski] = await Promise.all(
    ['barlow-400', 'barlow-500', 'barlow-600', 'barlow-condensed-600'].map((n) => zasob(`${n}.ttf`)),
  );
  const { a } = d;
  const data = d.data.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric' });
  const doc = new PDFDocument({
    autoFirstPage: false,
    bufferPages: true,
    font: zwykly as unknown as string,
    lang: 'pl-PL',
    info: {
      Title: `Analiza działki ${a.teren.nazwa}`,
      Author: 'Działkowiec',
      Subject: 'Chłonność, plan, zagrożenia i koncepcja zagospodarowania',
      Creator: `Działkowiec MCP ${WERSJA}`,
      CreationDate: d.data,
    },
  });
  for (const [n, k] of Object.entries({ zwykly, sredni, polgruby, waski })) doc.registerFont(n, k as Buffer);
  const kawalki: Buffer[] = [];
  doc.on('data', (k: Buffer) => kawalki.push(k));
  const gotowe = new Promise<Buffer>((ok, zle) => {
    doc.on('end', () => ok(Buffer.concat(kawalki)));
    doc.on('error', zle);
  });
  const s = new Arkusze(doc, { dzialka: a.teren.nazwa, analiza: a.id, data });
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
  if (w) {
    const h = s.svg(aksonometria(scena, 0, { szerokosc: 1000 }), POLE.x, POLE.w);
    s.y += h + 6;
    s.kafle(kafleWariantu(a, w));
  }
  if (d.wniosek) {
    s.naglowek('Wniosek');
    for (const x of d.wniosek.split(/\n+/)) if (x.trim()) s.tekst(x.trim(), { r: 10.6 });
  } else {
    s.naglowek('Najważniejsze');
    s.tabela(
      [{ szer: 26, kroj: 'polgruby' }, { szer: 100 }],
      najwazniejsze(d).map(([k, v]) => [k, v]),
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
    ['Kondygnacje', pl(w.bryly[0]?.kondygnacje ?? 0), `${pl(w.bryly[0]?.wysokosc ?? 0, 1)} m`],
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
  const rysunek = rysujRzut(dz, {
    wariant: w,
    obszarZabudowy: a.wynik.obszarZabudowy,
    budynki: a.teren.osm?.budynki,
    drogi: a.teren.osm?.drogi,
    szerokosc: Math.round(POLE.w / 0.7),
    okno,
  });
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
  const punkty = [
    ...d.zagrozenia.filter((z) => z.poziom !== 'ok' && z.zrob).map((z) => `${z.nazwa}: ${z.zrob}`),
    ...POZA_ZASIEGIEM.map((x) => `Sprawdź samodzielnie, bo nie ma tego w rejestrach online: ${x}`),
    'W umowie przedwstępnej zapisz warunek: uzyskanie decyzji lub zaświadczenia, od którego zależy budowa',
  ];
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
