import type { Zabudowa } from '../engine/typy.js';
import { pl } from './uchwala.js';

/** O jakiej zabudowie mówi zdanie z uchwały: ten sam paragraf ma często osobne zasady dla domów, bloków i usług. */

export const MIESZKANIA = pl(/mieszkaln|mieszkaniow|mieszka(?:ń|nia|niach|niami)(?!\w)/i);
export const USLUGI = pl(/usług|biur|handl|sprzedaż/i);
export const PRODUKCJA = pl(/produkc|magazyn|skład(?!\w*się)|\bhal[aei]?\b|logisty/i);
export const TYPY_DOMOW: Partial<Record<Zabudowa, RegExp>> = {
  jednorodzinna: /woln[oy]\s?-?stoj/i,
  blizniacza: /bliźnia/i,
  szeregowa: /szereg|grupow/i,
};

/** „Dla usług wolnostojących” mówi o sklepie na działce, a nie o domu wolnostojącym. */
const USLUGI_WOLNOSTOJACE = pl(/(usług\w*)\s+woln[oy]\s?-?stoj\w*/gi);

/** Czy zapis dotyczy tej zabudowy: 3 = wprost, 2 = mieszkań w ogóle, 1 = wszystkiego, 0 = czegoś innego. */
export function trafnosc(zapis: string, z: Zabudowa): number {
  const t = zapis.replace(USLUGI_WOLNOSTOJACE, '$1');
  if (z === 'magazynowa') return PRODUKCJA.test(t) ? 3 : MIESZKANIA.test(t) || USLUGI.test(t) ? 0 : 1;
  if (z === 'biurowa' || z === 'handlowa') return USLUGI.test(t) ? 3 : MIESZKANIA.test(t) || PRODUKCJA.test(t) ? 0 : 1;
  const wielo = /wielorodzinn/i.test(t);
  const jedno = /jednorodzinn/i.test(t);
  if (z === 'wielorodzinna')
    return wielo ? 3 : jedno ? 0 : MIESZKANIA.test(t) ? 2 : USLUGI.test(t) || PRODUKCJA.test(t) ? 0 : 1;
  const typ = Object.entries(TYPY_DOMOW).filter(([, r]) => r.test(t));
  if (typ.length) return typ.some(([k]) => k === z) ? 3 : 0;
  return jedno ? 3 : wielo ? 0 : MIESZKANIA.test(t) ? 2 : USLUGI.test(t) || PRODUKCJA.test(t) ? 0 : 1;
}
