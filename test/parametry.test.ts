import { describe, expect, it } from 'vitest';
import type { Zabudowa } from '../src/engine/typy.js';
import { pasujeDoSymbolu } from '../src/parametry.js';

describe('symbol terenu a wybrana zabudowa', () => {
  it.each<[string, Zabudowa, boolean | undefined]>([
    ['MWn.1', 'wielorodzinna', true],
    ['MWn.1', 'szeregowa', false],
    ['37MN', 'jednorodzinna', true],
    ['37MN', 'szeregowa', true],
    ['37MN', 'wielorodzinna', false],
    ['1MNW', 'szeregowa', false],
    ['1MNW-MWW', 'wielorodzinna', true],
    ['12MN-MW-U', 'biurowa', true],
    ['2U', 'wielorodzinna', false],
    ['5PU', 'magazynowa', true],
    ['4MU', 'wielorodzinna', undefined],
    ['4MU', 'biurowa', true],
    ['1ZP', 'wielorodzinna', undefined],
    ['', 'wielorodzinna', undefined],
  ])('%s, %s: %s', (symbol, z, jest) => expect(pasujeDoSymbolu(symbol, z)).toBe(jest));
});
