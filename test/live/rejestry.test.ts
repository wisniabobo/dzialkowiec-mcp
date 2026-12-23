import { describe, expect, it } from 'vitest';
import { odszukaj, plan, type Teren, wczytaj, zagrozenia } from '../../src/analiza.js';
import { pobierzTransakcje } from '../../src/data/transakcje.js';
import { znajdzZapisy } from '../../src/data/uchwala.js';
import { KATEGORIE } from '../../src/data/zagrozenia.js';
import { doPuwg } from '../../src/geo/dzialka.js';
import { punktWewnetrzny } from '../../src/geo/geometria.js';

/**
 * Sprawdza, czy urzędowe usługi nadal odpowiadają tak, jak oczekuje kod. Zależy od cudzych serwerów,
 * więc nie blokuje wydań: `npm run test:live`.
 */
const teren = async (q: string): Promise<Teren> => {
  const t = await odszukaj(q);
  if (!('wybor' in t)) throw new Error(`nie znaleziono ${q}`);
  return wczytaj(t.wybor);
};

describe('wyszukiwanie działek', () => {
  it.each([
    ['identyfikator', '141201_1.0001.6509'],
    ['adres', 'Kraków, Rynek Główny 1'],
    ['współrzędne', '50.0617, 19.9373'],
  ])('%s', async (_, q) => {
    const t = await teren(q);
    expect(t.dzialka.powierzchnia).toBeGreaterThan(10);
    expect(t.dzialka.boki.length).toBeGreaterThanOrEqual(3);
  });
  it('kilka działek naraz jako jeden teren', async () => {
    const t = await teren('142106_2.0015.1686/*');
    expect(t.ewid.length).toBeGreaterThan(1);
  });
});

describe('plan i uchwała', () => {
  it('krakowska działka ma plan z symbolem i czytelną uchwałą', async () => {
    const p = await plan(await teren('126102_9.0042.796'));
    expect(p.mpzp.jest).toBe(true);
    expect(p.mpzp.symbol).toBe('MWn.1');
    const link = p.mpzp.linki.find((l) => l.includes('bip.krakow.pl'));
    const { w } = await znajdzZapisy(link as string, p.mpzp.symbol);
    expect(w.znaleziono).toBe(true);
    expect(w.tresc).toMatch(/intensywności zabudowy: 0,1 – 1,2/);
  });
});

describe('zagrożenia', () => {
  it('co najmniej 13 z 16 sprawdzeń daje odpowiedź', async () => {
    const t = await teren('141201_1.0001.6509');
    const z = await zagrozenia(t, plan(t));
    expect(z).toHaveLength(Object.keys(KATEGORIE).length);
    const nieznane = z.filter((x) => x.poziom === 'brak danych').map((x) => x.nazwa);
    expect(nieznane.length, `bez danych: ${nieznane.join(', ')}`).toBeLessThanOrEqual(3);
  });
  it('dolina Wisły pod Krakowem jest w strefie zalewowej', async () => {
    const t = await teren('50.0486, 19.9390');
    const [z] = await zagrozenia(t, null, ['powodz']);
    expect(['stop', 'uwaga']).toContain(z?.poziom);
  });
});

it('Rejestr Cen Nieruchomości zwraca transakcje', async () => {
  const t = await teren('126102_9.0042.796');
  const lista = await pobierzTransakcje({
    punkt: doPuwg(t.dzialka, punktWewnetrzny(t.dzialka.obrys)),
    rodzaj: 'lokale',
    promien: 500,
    odDaty: '2024-01-01',
  });
  expect(lista.length).toBeGreaterThan(0);
});
