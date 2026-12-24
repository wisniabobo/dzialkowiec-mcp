import type { OsDrogi } from '../engine/typy.js';
import { type Bok, type Dzialka, doPuwg, kompleksy, type Sasiedztwo } from '../geo/dzialka.js';
import { obwod, odleglosc, type Pierscien, type Punkt, pole, wewnatrz } from '../geo/geometria.js';
import { ewidencjaWPunkcie, sasiedztwoZUzytku } from './egib.js';
import { sprobuj } from './http.js';
import type { OtoczenieOsm } from './osm.js';
import { dzialkaWPunkcie } from './uldk.js';

/** Punkty 2 m za granicą: po jednym na bok, na długich bokach kilka. */
function probki(b: Bok): Punkt[] {
  const n = Math.min(4, Math.max(1, Math.round(b.dlugosc / 45)));
  const wynik: Punkt[] = [];
  for (let i = 0; i < n; i++) {
    let z = ((i + 0.5) / n) * b.dlugosc;
    for (let k = 1; k < b.punkty.length; k++) {
      const p = b.punkty[k - 1] as Punkt;
      const q = b.punkty[k] as Punkt;
      const L = odleglosc(p, q);
      if (z <= L && L > 0) {
        const t = z / L;
        wynik.push({
          x: p.x + (q.x - p.x) * t + ((q.y - p.y) / L) * 2,
          y: p.y + (q.y - p.y) * t - ((q.x - p.x) / L) * 2,
        });
        break;
      }
      z -= L;
    }
  }
  return wynik;
}

/** Droga biegnie przez działkę sąsiednią, gdy jej oś leży w tej działce na odcinku ponad 8 m. */
function drogaWDzialce(obrys: Pierscien, drogi: OsDrogi[]): OsDrogi | undefined {
  return drogi.find((r) => {
    let wSrodku = 0;
    for (let i = 1; i < r.linia.length; i++) {
      const a = r.linia[i - 1] as Punkt;
      const b = r.linia[i] as Punkt;
      const L = odleglosc(a, b);
      const n = Math.max(1, Math.ceil(L / 2));
      for (let k = 0; k < n; k++) {
        const t = (k + 0.5) / n;
        if (wewnatrz({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, [obrys])) wSrodku += L / n;
      }
      if (wSrodku > 8) return true;
    }
    return false;
  });
}

export interface Sasiad {
  id: string;
  powierzchnia: number;
  bok: string;
}

export interface WynikSasiedztwa {
  /** Identyfikatory działek drogowych, przez które działka może mieć dojazd. */
  dzialkiDrogowe: string[];
  /** Sąsiednie działki bez budynków: kandydaci do dokupienia i połączenia. */
  wolne: Sasiad[];
  uwagi: string[];
}

/** Najdłuższe boki każdej osobnej części terenu; przy wielu częściach po kilka, żeby nie mnożyć zapytań. */
function istotneBoki(d: Dzialka): Bok[] {
  const czesci = kompleksy(d).slice(0, 5);
  return czesci.flatMap((c) =>
    [...c.boki]
      .sort((a, b) => b.dlugosc - a.dlugosc)
      .slice(0, czesci.length > 1 ? 6 : 12)
      .filter((b) => b.dlugosc >= 3),
  );
}

/** Pobiera działki za granicą z wyprzedzeniem, równolegle z resztą danych. Odpowiedzi czekają w pamięci. */
export const uprzedzSasiadow = (d: Dzialka): Promise<unknown> =>
  Promise.all(istotneBoki(d).flatMap((b) => probki(b).map((p) => sprobuj(dzialkaWPunkcie(doPuwg(d, p))))));

/**
 * Ustala, co leży za każdym bokiem działki. Najpierw użytek z ewidencji (dr, Ls, Tk…),
 * a gdy powiat go nie udostępnia, oś drogi i budynki z OpenStreetMap. `ewidencja: false` pomija powiat, który milczy:
 * krajowa usługa czeka na niego kilka sekund przy każdym pytaniu.
 */
export async function rozpoznajSasiedztwo(
  d: Dzialka,
  osm: OtoczenieOsm | null,
  { ewidencja = true }: { ewidencja?: boolean } = {},
): Promise<WynikSasiedztwa> {
  const drogowe = new Set<string>();
  const wolne = new Map<string, Sasiad>();
  let bezUzytkow = 0;
  let zbadane = 0;
  let poKsztalcie = false;
  await Promise.all(
    istotneBoki(d).map(async (b) => {
      const glosy = await Promise.all(
        probki(b).map(async (p): Promise<{ s: Sasiedztwo; opis?: string }> => {
          const pp = doPuwg(d, p);
          const [ew, dz] = await Promise.all([
            ewidencja ? sprobuj(ewidencjaWPunkcie(pp)) : null,
            sprobuj(dzialkaWPunkcie(pp)),
          ]);
          zbadane++;
          const zUzytku = ew?.ok && ew.dane ? sasiedztwoZUzytku(ew.dane.uzytki) : 'nieznane';
          const id = (dz.ok && dz.dane?.id) || (ew?.ok && ew.dane?.id) || '';
          const obrys = dz.ok
            ? dz.dane?.obrysy[0]?.map((q) => ({ x: q.x - d.poczatek.x, y: q.y - d.poczatek.y }))
            : undefined;
          const droga = obrys ? drogaWDzialce(obrys, osm?.drogi ?? []) : undefined;
          if (zUzytku === 'droga' || (zUzytku === 'nieznane' && droga)) {
            if (id) drogowe.add(id);
            return { s: 'droga', opis: droga?.nazwa || undefined };
          }
          const wydluzona = obrys ? obwod(obrys) ** 2 / Math.max(1, pole([obrys])) > 90 : false;
          const zabudowana =
            !!obrys && (osm?.budynki ?? []).some((q) => q.rzut[0]?.[0] && wewnatrz(q.rzut[0][0], [obrys]));
          if (id && obrys && !zabudowana && !wydluzona && (zUzytku === 'niezabudowana' || zUzytku === 'nieznane'))
            wolne.set(id, { id, powierzchnia: Math.round(pole([obrys])), bok: b.id });
          if (zUzytku !== 'nieznane') return { s: zUzytku };
          bezUzytkow++;
          if (!obrys) return { s: 'nieznane' };
          if (wydluzona && !zabudowana) {
            // Długa, wąska działka bez zabudowy to niemal zawsze pas drogowy.
            poKsztalcie = true;
            if (id) drogowe.add(id);
            return { s: 'droga' };
          }
          return { s: zabudowana ? 'zabudowana' : 'niezabudowana' };
        }),
      );
      const kolejnosc: Sasiedztwo[] = ['droga', 'kolej', 'las', 'woda', 'zabudowana', 'niezabudowana', 'nieznane'];
      const licz = (s: Sasiedztwo) => glosy.filter((g) => g.s === s).length;
      const naj = kolejnosc.reduce((a, s) => (licz(s) > licz(a) ? s : a), 'nieznane' as Sasiedztwo);
      b.sasiedztwo = naj;
      b.opis = glosy.find((g) => g.s === naj && g.opis)?.opis;
    }),
  );
  const uwagi: string[] = [];
  if (zbadane && bezUzytkow > zbadane / 2)
    uwagi.push(
      'Powiat nie udostępnia użytków gruntowych, więc drogi i zabudowę po sąsiedzku rozpoznano z OpenStreetMap.',
    );
  if (poKsztalcie)
    uwagi.push('Część boków uznano za przylegające do drogi po kształcie sąsiedniej działki. Potwierdź to na mapie.');
  return { dzialkiDrogowe: [...drogowe], wolne: [...wolne.values()], uwagi };
}
