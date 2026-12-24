import { type Obszar, odsun, type Pierscien } from '../geo/geometria.js';
import { MODEL } from './pum.js';
import type { Bryla } from './typy.js';

export interface Pietro {
  rzut: Pierscien;
  /** Poziom podłogi i stropu nad terenem [m]. Parter sięga terenu, ostatnie piętro obejmuje stropodach albo okap. */
  z0: number;
  z1: number;
}

/** Kondygnacje budynku od parteru w górę. Z tego samego korzystają widok 3D, DXF, IFC i GLB. */
export function pietra(b: Bryla): Pietro[] {
  // Pod dachem stromym ściany kończą się na okapie; na poddaszu zostaje z nich ścianka kolankowa.
  const szczytScian = b.dach?.okap ?? b.wysokosc;
  return Array.from({ length: b.kondygnacje }, (_, k) => {
    const ostatnie = k === b.kondygnacje - 1;
    return {
      rzut: ostatnie && b.cofnieta ? b.cofnieta : b.rzut,
      z0: k === 0 ? 0 : b.cokol + k * b.wysokoscKondygnacji,
      z1: ostatnie ? szczytScian : b.cokol + (k + 1) * b.wysokoscKondygnacji,
    };
  });
}

/** Obrys cofniętej ostatniej kondygnacji albo nic, gdy po cofnięciu zostaje zbyt wąsko. */
export function cofnij(rzut: Obszar): Pierscien | undefined {
  const o = odsun(rzut, -MODEL.cofniecie);
  return o.length === 1 ? o[0] : undefined;
}
