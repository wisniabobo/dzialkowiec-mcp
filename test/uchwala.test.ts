import { describe, expect, it } from 'vitest';
import { adresPrywatny, sprawdzAdres } from '../src/data/publiczny.js';
import { wyciagZUchwaly, wzorSymbolu } from '../src/data/uchwala.js';

describe('symbol terenu', () => {
  it('różne zapisy tego samego symbolu', () => {
    const w = wzorSymbolu('1MW');
    for (const t of ['terenu 1MW ustala', 'symbolem 1 MW,', 'oznaczonego 1.MW.']) expect(t).toMatch(w);
  });
  it('nie myli z innym terenem', () => {
    const w = wzorSymbolu('1MW');
    for (const t of ['terenu 11MW', 'terenu 1MWU', 'terenu 1MN', '21.1MWx']) expect(t).not.toMatch(w);
    expect('teren MW.12').not.toMatch(wzorSymbolu('MW.1'));
    expect('teren MW/U').toMatch(wzorSymbolu('MW/U'));
  });
});

const UCHWALA = `§ 1. 1. Uchwala się miejscowy plan zagospodarowania przestrzennego.
§ 5. Zasady parkowania: ustala się minimalną liczbę miejsc postojowych: 1,2 miejsca na każde mieszkanie.
§ 12. 1. Dla terenu oznaczonego symbolem 1MW ustala się:
1) przeznaczenie: zabudowa mieszkaniowa wielorodzinna;
2) maksymalna intensywność zabudowy: 1,4;
3) maksymalna wysokość zabudowy: 16 m;
4) minimalny udział powierzchni biologicznie czynnej: 30%.
§ 13. 1. Dla terenu oznaczonego symbolem 11MW ustala się: maksymalna wysokość zabudowy: 25 m.
§ 20. Uchwała wchodzi w życie po upływie 14 dni.`;

describe('wyciąg z uchwały', () => {
  it('zwraca właściwy teren i zasady parkowania, bez sąsiedniego terenu', () => {
    const w = wyciagZUchwaly(UCHWALA, '1MW');
    expect(w.znaleziono).toBe(true);
    expect(w.tresc).toContain('intensywność zabudowy: 1,4');
    expect(w.tresc).toContain('1,2 miejsca na każde mieszkanie');
    expect(w.tresc).not.toContain('25 m');
    expect(w.symbole).toContain('11MW');
  });
  it('gdy symbolu nie ma w tekście, mówi o tym', () => {
    expect(wyciagZUchwaly(UCHWALA, '7U').znaleziono).toBe(false);
  });
  it('mieści się w limicie', () => {
    expect(wyciagZUchwaly(UCHWALA.repeat(60), '1MW', 900).tresc.length).toBeLessThanOrEqual(1000);
  });
});

describe('ochrona przed adresami wewnętrznymi', () => {
  it('rozpoznaje adresy prywatne', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:10.0.0.1',
      '0.0.0.0',
    ])
      expect(adresPrywatny(ip), ip).toBe(true);
    for (const ip of ['8.8.8.8', '172.32.0.1', '193.17.41.99', '2606:4700::1111'])
      expect(adresPrywatny(ip), ip).toBe(false);
  });
  it('odrzuca złe adresy', async () => {
    for (const u of [
      'file:///etc/passwd',
      'http://127.0.0.1/x',
      'http://localhost/x',
      'https://a:b@example.com/',
      'http://[::1]/',
      'http://169.254.169.254/latest',
      'https://example.com:22/',
      'nie-adres',
    ])
      await expect(sprawdzAdres(u), u).rejects.toThrow();
  });
});
