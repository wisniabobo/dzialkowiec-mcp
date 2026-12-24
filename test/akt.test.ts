import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { tekstAktuXml, tekstRtf, tekstWorda, toAktXml, toRtf, zArchiwum } from '../src/data/akt.js';
import { limityZTekstu } from '../src/data/limity.js';
import { wyciagZUchwaly } from '../src/data/uchwala.js';
import { plikiZip, toZip } from '../src/data/zip.js';

/** Najprostsze poprawne archiwum: nagłówki lokalne, katalog i jego koniec. */
function zip(pliki: Record<string, string>, spakuj = true): Buffer {
  const lokalne: Buffer[] = [];
  const katalog: Buffer[] = [];
  let miejsce = 0;
  for (const [nazwa, tresc] of Object.entries(pliki)) {
    const n = Buffer.from(nazwa);
    const surowe = Buffer.from(tresc);
    const dane = spakuj ? deflateRawSync(surowe) : surowe;
    const wspolne = Buffer.alloc(26);
    wspolne.writeUInt16LE(20, 0);
    wspolne.writeUInt16LE(spakuj ? 8 : 0, 4);
    wspolne.writeUInt32LE(dane.length, 14);
    wspolne.writeUInt32LE(surowe.length, 18);
    wspolne.writeUInt16LE(n.length, 22);
    const l = Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), wspolne, n, dane]);
    const reszta = Buffer.alloc(14);
    reszta.writeUInt32LE(miejsce, 10);
    katalog.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), wspolne, reszta, n]));
    lokalne.push(l);
    miejsce += l.length;
  }
  const k = Buffer.concat(katalog);
  const koniec = Buffer.alloc(22);
  koniec.writeUInt32LE(0x06054b50, 0);
  koniec.writeUInt16LE(katalog.length, 8);
  koniec.writeUInt16LE(katalog.length, 10);
  koniec.writeUInt32LE(k.length, 12);
  koniec.writeUInt32LE(miejsce, 16);
  return Buffer.concat([...lokalne, k, koniec]);
}

/** Tak wygląda uchwała w urzędowym formacie, w którym gminy wysyłają ją do dziennika. */
const XML = `<?xml version="1.0" encoding="utf-8"?>
<uchwala xmlns="http://www.crd.gov.pl/xml/schematy/edap/2010/01/02" id="X" status="uchwalony">
<rozdzial id="r" nr="2"><tytul nr="2">Przepisy szczegółowe</tytul>
<paragraf id="p" nr="5" par="70">Uchwala się następujące karty terenów:<ustep id="u" nr="1" par="71">Karta terenu nr 001:
<tabela-word><kolumny-podzial><kolumna-szerokosc>176.5</kolumna-szerokosc></kolumny-podzial>
<wiersz><komorka rozmiar-czcionki="11"><akapit><fragment>1)<nbsp/>symbol i nr terenu:</fragment></akapit></komorka><komorka><akapit><fragment>1MW;</fragment></akapit></komorka></wiersz>
<wiersz><komorka><akapit><fragment>4)<nbsp/>wskaźniki zagospodarowania terenu:</fragment></akapit></komorka></wiersz>
<wiersz><komorka><akapit>a) parametry zabudowy:</akapit></komorka><komorka><akapit>- wysokość zabudowy do 40&#160;m,</akapit><akapit>- liczba kondygnacji nadziemnych od 3 do 11,</akapit><akapit>- intensywność zabudowy od 0,1 do 4,4,</akapit></komorka></wiersz>
<wiersz><komorka><akapit>b) dachy: płaskie;</akapit></komorka></wiersz>
</tabela-word></ustep></paragraf></rozdzial></uchwala>`;

describe('uchwała spakowana albo zapisana inaczej niż w PDF', () => {
  it('z urzędowego XML powstaje tekst, z którego da się odczytać limity i dach', () => {
    expect(toAktXml(XML)).toBe(true);
    const t = tekstAktuXml(XML);
    expect(t).toContain('§ 5. Uchwala się następujące karty terenów:\n1. Karta terenu nr 001:');
    expect(t).not.toContain('176.5');
    const w = wyciagZUchwaly(t, '1MW');
    expect(w.znaleziono).toBe(true);
    const o = limityZTekstu(w, 'wielorodzinna', '1MW');
    expect(Object.fromEntries(o.limity.map((l) => [l.pole, l.wartosc]))).toMatchObject({
      wysokosc: 40,
      kondygnacje: 11,
      intensywnosc: 4.4,
    });
    expect(o.zasady.find((z) => z.pole === 'dach')).toMatchObject({ wartosc: 'plaski' });
  });

  it('w archiwum wybiera akt, a nie załącznik', () => {
    const z = zip({
      'metadane.xml': '<x/>',
      'Zalacznik1.pdf': '%PDF- rysunek',
      'akt.xml': XML,
      'akt.pdf': '%PDF- akt',
    });
    expect(toZip(z)).toBe(true);
    expect(plikiZip(z).map((p) => p.nazwa)).toHaveLength(4);
    expect(zArchiwum(z)).toMatchObject({ tekst: expect.stringContaining('§ 5.') });
    const bezXml = zArchiwum(zip({ 'Zalacznik1.pdf': '%PDF- rysunek', 'uchwala.pdf': '%PDF- akt' }, false));
    expect(bezXml).toMatchObject({ nazwa: 'uchwala.pdf' });
    expect(zArchiwum(zip({ 'mapa.jpg': 'x' }))).toBeNull();
  });

  it('czyta akapity dokumentu Worda', () => {
    const docx =
      '<w:document><w:p><w:r><w:t>§ 5. Teren 1MN:</w:t></w:r></w:p><w:p><w:r><w:t>wysokość do 9&#160;m &amp; dach</w:t></w:r><w:r><w:tab/><w:t>stromy</w:t></w:r></w:p></w:document>';
    expect(tekstWorda(docx)).toBe('§ 5. Teren 1MN:\nwysokość do 9 m & dach stromy');
    expect(zArchiwum(zip({ 'word/document.xml': docx }))).toMatchObject({ tekst: expect.stringContaining('1MN') });
  });

  it('czyta RTF: polskie litery, numery list i unikod, bez krojów i obrazków', () => {
    const rtf = Buffer.from(
      String.raw`{\rtf1\ansi\ansicpg1250\uc1{\fonttbl{\f0\fcharset238 Times New Roman;}}{\*\generator Word;}{\info{\title Projekt}}
{\header strona 1}\pard \'a7 7. Tereny MW1:\par {\listtext\pard 1)\tab}wysoko\'9c\'e6 zabudowy: do 15\~m,\par
2) dach: p\u322?aski{\pict\wmetafile8 0102ff};\par \{uwaga\}}`,
      'latin1',
    );
    expect(toRtf(rtf)).toBe(true);
    expect(tekstRtf(rtf)).toBe('§ 7. Tereny MW1:\n1) wysokość zabudowy: do 15 m,\n2) dach: płaski;\n{uwaga}');
  });

  it('uszkodzone archiwum nie wywraca programu', () => {
    const z = zip({ 'akt.xml': XML });
    expect(plikiZip(z.subarray(0, z.length - 30))).toEqual([]);
    expect(plikiZip(Buffer.from('PK\u0003\u0004zwykły tekst, który tylko udaje archiwum'))).toEqual([]);
  });
});
