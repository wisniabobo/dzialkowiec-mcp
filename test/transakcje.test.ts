import { describe, expect, it } from 'vitest';
import { type Xml, xml } from '../src/data/ogc.js';
import { przetworzTransakcje } from '../src/data/transakcje.js';
import { opisTransakcji } from '../src/tools/tekst.js';

const rekord = (o: Record<string, string>) => {
  const pola = {
    TRAN_LOKALNY_ID_IIP: 'a',
    DOK_DATA: '2026-05-01',
    DOK_TWORCA: 'KANCELARIA JAN PRZYKŁADOWY',
    NIER_UDZIAL: '1/1',
    TRAN_RODZAJ_TRANS: 'wolnyRynek',
    ...o,
  };
  const t = Object.entries(pola)
    .map(([k, v]) => `<ms:${k}>${v}</ms:${k}>`)
    .join('');
  return xml(
    `<ms:dzialki xmlns:ms="x"><gml:boundedBy xmlns:gml="g"><gml:Envelope><gml:lowerCorner>480000 600000</gml:lowerCorner><gml:upperCorner>480020 600020</gml:upperCorner></gml:Envelope></gml:boundedBy>${t}</ms:dzialki>`,
  ).dzialki as Xml;
};
const z = { punkt: { x: 600010, y: 480310 }, rodzaj: 'dzialki' as const, promien: 1000, odDaty: '2025-01-01' };

describe('transakcje', () => {
  it('liczy cenę za metr i odległość', () => {
    const [t] = przetworzTransakcje(
      [rekord({ DZI_CENA_BRUTTO: '500000', DZI_POW_EWID: '1000', NIER_RODZAJ: 'nieruchomoscGruntowaNiezabudowana' })],
      z,
    );
    expect(t).toMatchObject({ cena: 500000, powierzchnia: 1000, zaMetr: 500, odleglosc: 300, opis: 'niezabudowana' });
  });

  it('pomija udziały, przetargi i ceny wspólne dla wielu działek', () => {
    expect(
      przetworzTransakcje([rekord({ DZI_CENA_BRUTTO: '9000', DZI_POW_EWID: '1000', NIER_UDZIAL: '1/8' })], z),
    ).toEqual([]);
    expect(
      przetworzTransakcje(
        [rekord({ DZI_CENA_BRUTTO: '90000', DZI_POW_EWID: '1000', TRAN_RODZAJ_TRANS: 'przetarg' })],
        z,
      ),
    ).toEqual([]);
    const wspolna = { TRAN_CENA_BRUTTO: '800000', DZI_POW_EWID: '1000' };
    expect(przetworzTransakcje([rekord(wspolna), rekord(wspolna)], z)).toEqual([]);
  });

  it('nie zgaduje jednostek: powierzchnia wpisana w hektarach wypada', () => {
    expect(przetworzTransakcje([rekord({ DZI_CENA_BRUTTO: '500000', DZI_POW_EWID: '0.12' })], z)).toEqual([]);
  });

  it('nazwisko notariusza nie wychodzi na zewnątrz, a odpowiedź nie zawiera wyceny', () => {
    const t = przetworzTransakcje([rekord({ DZI_CENA_BRUTTO: '500000', DZI_POW_EWID: '1000' })], z);
    const tekst = opisTransakcji(t, 'działki', 1000, '2025-01-01', 10);
    expect(JSON.stringify(t) + tekst).not.toContain('PRZYKŁADOWY');
    expect(tekst).toContain('bez wyceny');
    expect(tekst).not.toMatch(/średnia|mediana/i);
  });
});
