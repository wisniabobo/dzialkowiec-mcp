import { describe, expect, it } from 'vitest';
import { taSamaUlica, wariantyAdresu } from '../src/data/adresy.js';

describe('adres zapisany po ludzku', () => {
  it.each([
    ['Kraków, Długa 5', 'Kraków, Długa 5'],
    ['ul. Długa 5, Kraków', 'Kraków, Długa 5'],
    ['Długa 5, Kraków', 'Kraków, Długa 5'],
    ['Długa 5 Kraków', 'Kraków, Długa 5'],
    ['Kraków Długa 5', 'Kraków, Długa 5'],
    ['Kraków ulica Długa 5', 'Kraków, Długa 5'],
    ['30-001 Kraków, ul. Długa 5', 'Kraków, Długa 5'],
    ['Długa 5, 30-001 Kraków', 'Kraków, Długa 5'],
    ['Kraków, Długa 5/7', 'Kraków, Długa 5'],
    ['Nowy Targ Kościuszki 12', 'Nowy Targ, Kościuszki 12'],
    ['Aleja Jana Pawła II 12, Bielsko-Biała', 'Bielsko-Biała, Aleja Jana Pawła II 12'],
  ])('„%s” prowadzi do „%s”', (q, cel) => expect(wariantyAdresu(q)).toContain(cel));

  it('numer z ukośnikiem próbuje najpierw w całości', () => {
    const w = wariantyAdresu('Warszawa, Marszałkowska 10/16');
    expect(w[0]).toBe('Warszawa, Marszałkowska 10/16');
    expect(w).toContain('Warszawa, Marszałkowska 10');
  });
});

describe('podstawiona ulica', () => {
  it.each([
    ['Nowy Targ, Kościuszki 12', 'Nowy Targ, Kościelna 12, 34-400', false],
    ['Nowy Targ, Kościuszki 12', 'Nowy Targ, Tadeusza Kościuszki 12, 34-400', true],
    ['Raszyn, Aleja Krakowska 29', 'Raszyn, Al. Krakowska 29, 05-090', true],
    ['Bielsko-Biała, Jana Pawła II 5', 'Bielsko-Biała, Jana Pawła II 5, 43-300', true],
    ['Warszawa, Marszałkowska 8', 'Warszawa, ulica Markowska 8', false],
    ['Dawidy 12', 'Dawidy, 12, 05-090', true],
  ])('„%s” a „%s”: %s', (q, o, jest) => expect(taSamaUlica(q, o)).toBe(jest));
});
