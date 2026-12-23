import PDFDocument from 'pdfkit';
import { WERSJA, zasob } from '../zasoby.js';
import { rysujSvg } from './svgDoPdf.js';

/** Arkusze A4 z ramką i tabelką rysunkową, wspólne dla raportu i przykładu porównawczego. */

type Pdf = InstanceType<typeof PDFDocument>;
export const MM = 72 / 25.4;
export const A4 = { w: 595.28, h: 841.89 };
const RAMKA = { x: 20 * MM, y: 8 * MM, w: A4.w - 28 * MM, h: A4.h - 16 * MM };
const TABELKA = 13 * MM;
export const POLE = {
  x: RAMKA.x + 6 * MM,
  y: RAMKA.y + 8 * MM,
  w: RAMKA.w - 12 * MM,
  dol: RAMKA.y + RAMKA.h - TABELKA - 5 * MM,
};
export const TUSZ = '#15191c';
export const SZARY = '#56616a';
export const LINIA = '#c9d0d6';
export const CZERWIEN = '#c0192a';
export const ZIELEN = '#35702a';
export const BURSZTYN = '#8f5600';

export const pl = (v: number, m = 0) =>
  v.toLocaleString('pl-PL', { maximumFractionDigits: m, useGrouping: 'always' }).replace(/\s/g, '\u00a0');
export const proc = (v: number, m = 0) => `${pl(v * 100, m)}%`;
/** Krótkie słowa („z”, „na”) nie mogą zostać na końcu wiersza, a jednostka nie może oderwać się od liczby. */
export const bezWiszacych = (t: string) =>
  t
    .replace(
      /(^|[\s(„])([aiouwzAIOUWZ]|na|do|od|we|ze|po|nr|§|m²|ok\.|art\.|poz\.|ust\.|pkt|wys\.|int\.) /g,
      '$1$2\u00a0',
    )
    .replace(/(\d) (m²|m|km|ha|cm|zł|kond\.|r\.|kondygnacj\w*|miejsc\w*)(?=[\s.,;)]|$)/g, '$1\u00a0$2');

type Kroj = 'zwykly' | 'sredni' | 'polgruby' | 'waski';
export interface OpcjeTekstu {
  x?: number;
  szer?: number;
  r?: number;
  kolor?: string;
  kroj?: Kroj;
  po?: number;
  wyrownaj?: 'left' | 'right' | 'center';
  link?: string;
}
export interface Kolumna {
  szer: number;
  wyrownaj?: 'left' | 'right';
  kroj?: Kroj;
  kolor?: (t: string) => string;
}

export class Arkusze {
  y = 0;
  private strony: { tytul: string; skala: string }[] = [];
  constructor(
    readonly doc: Pdf,
    /** Stałe pola tabelki rysunkowej: czego dotyczy dokument, data i numer analizy albo wersji. */
    private opis: { dzialka: string; analiza: [nazwa: string, wartosc: string]; data: string },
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
        [...opis.analiza, 0.08],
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

export const dataPl = (d: Date) => d.toLocaleDateString('pl-PL', { day: '2-digit', month: '2-digit', year: 'numeric' });

/** Pusty dokument z osadzonymi krojami; `gotowe` oddaje plik po `doc.end()`. */
export async function nowyDokument(o: { tytul: string; temat: string; data: Date }) {
  const [zwykly, sredni, polgruby, waski] = await Promise.all(
    ['barlow-400', 'barlow-500', 'barlow-600', 'barlow-condensed-600'].map((n) => zasob(`${n}.ttf`)),
  );
  const doc = new PDFDocument({
    autoFirstPage: false,
    bufferPages: true,
    font: zwykly as unknown as string,
    lang: 'pl-PL',
    info: {
      Title: o.tytul,
      Author: 'Działkowiec',
      Subject: o.temat,
      Creator: `Działkowiec MCP ${WERSJA}`,
      CreationDate: o.data,
    },
  });
  for (const [n, k] of Object.entries({ zwykly, sredni, polgruby, waski })) doc.registerFont(n, k as Buffer);
  const kawalki: Buffer[] = [];
  doc.on('data', (k: Buffer) => kawalki.push(k));
  const gotowe = new Promise<Buffer>((ok, zle) => {
    doc.on('end', () => ok(Buffer.concat(kawalki)));
    doc.on('error', zle);
  });
  return { doc, gotowe };
}
