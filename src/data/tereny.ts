import type { Dzialka } from '../geo/dzialka.js';
import { type Obszar, type Punkt, pole, prostokat, przeciecie, ramkaObszaru, uprosc } from '../geo/geometria.js';
import { BladZrodla, GODZINA, sprobuj } from './http.js';
import { linieGml, napis, wfs, wielokatyGml, type Xml } from './ogc.js';
import { drogaWPlanie } from './symbole.js';

/**
 * Rysunki planów w postaci wektorów. Kilkaset gmin prowadzi plany w jednym systemie, który udostępnia przez WFS
 * dokładne granice terenów z symbolami i linie zabudowy. Tam nie trzeba niczego odczytywać z obrazka.
 */
const SERWIS = 'https://vmpzp.igeomap.pl/cgi-bin/plany';
export const ZRODLO_TERENOW = 'Rysunek planu w wektorach (e-mapa gminy)';

export interface TerenPlanu {
  symbol: string;
  nazwa: string;
  /** Granice terenu w układzie działki. */
  obrys: Obszar;
  /** Jaka część działki leży w tym terenie, 0–1. */
  udzial: number;
}

export interface LiniaZabudowy {
  punkty: Punkt[];
  /** Linia obowiązująca: ściana ma stanąć dokładnie na niej, a nie tylko jej nie przekraczać. */
  obowiazujaca: boolean;
}

export interface RysunekWektorowy {
  /** Tereny na działce od największego i ulice tuż obok, przycięte do okolicy działki. */
  tereny: TerenPlanu[];
  linie: LiniaZabudowy[];
  uchwala?: { numer: string; data: string; nazwa: string; od?: string };
}

const WOKOL = 45;
/** Od takiej części działki teren się liczy; mniejsze skrawki to niedokładność rysunku. */
const SKRAWEK = 0.01;

const pole_ = (w: Xml, k: string) => napis(w[k]).replace(/\s+/g, ' ').trim();
const SYMBOL = /^(?=.{1,16}$)[\d.\s/-]*[A-Z]/;

/** Null, gdy gmina nie prowadzi planów w tym systemie albo działka nie leży w żadnym terenie. */
export async function rysunekWektorowy(d: Dzialka, gmina: string): Promise<RysunekWektorowy | null> {
  if (!/^\d{6}$/.test(gmina)) return null;
  const b = ramkaObszaru(d.obrys);
  const { x, y } = d.poczatek;
  const ramka = `${b.minY + y - WOKOL},${b.minX + x - WOKOL},${b.maxY + y + WOKOL},${b.maxX + x + WOKOL},urn:ogc:def:crs:EPSG::2180`;
  const warstwa = (nazwa: string) =>
    wfs(
      `${SERWIS}/${gmina}`,
      { TYPENAMES: `ms:${nazwa}`, COUNT: 600, BBOX: ramka },
      { zrodlo: ZRODLO_TERENOW, waznosc: 12 * GODZINA, limitCzasu: 8000, proby: 1 },
    );
  let surowe: Xml[];
  try {
    surowe = await warstwa('lay63');
  } catch (e) {
    // Kod 404 znaczy, że gmina korzysta z innego systemu, a nie że planu nie ma.
    if (e instanceof BladZrodla && e.status === 404) return null;
    throw e;
  }
  const okno = [prostokat(b.minX - WOKOL, b.minY - WOKOL, b.maxX + WOKOL, b.maxY + WOKOL)];
  const lokalnie = (o: Punkt[]) => o.map((p) => ({ x: p.x - x, y: p.y - y }));
  const tereny = surowe
    .flatMap((w): (TerenPlanu & { plan: string })[] => {
      const etykieta = pole_(w, 'etykieta') || pole_(w, 'symbol');
      const opis = pole_(w, 'opis');
      const symbol = etykieta || (SYMBOL.test(opis) ? opis : '');
      const obrys = przeciecie(
        wielokatyGml(w.msGeometry ?? w.geom).flatMap((o) => o.map(lokalnie)),
        okno,
      ).map((r) => uprosc(r, 0.03));
      if (!symbol || !obrys.length) return [];
      const udzial = pole(przeciecie(obrys, d.obrys)) / d.powierzchnia;
      return [{ symbol, nazwa: opis === symbol ? '' : opis, obrys, udzial, plan: pole_(w, 'plan_id') }];
    })
    .sort((a, c) => c.udzial - a.udzial);
  const glowny = tereny[0];
  if (!glowny || glowny.udzial < SKRAWEK) return null;

  const [linie, plany] = await Promise.all([sprobuj(warstwa('lay22')), sprobuj(warstwa('lay10'))]);
  const akt = plany.ok ? plany.dane.find((p) => pole_(p, 'id') === glowny.plan) : undefined;
  return {
    tereny: tereny.filter((t) => t.udzial > 0.001 || drogaWPlanie(t.symbol)).map(({ plan: _, ...t }) => t),
    linie: linie.ok
      ? linie.dane
          .filter((l) => pole_(l, 'plan_id') === glowny.plan)
          .flatMap((l) =>
            linieGml(l).map((p) => ({ punkty: lokalnie(p), obowiazujaca: /obowi[aą]zuj/i.test(pole_(l, 'opis')) })),
          )
      : [],
    uchwala:
      akt && pole_(akt, 'uchwala')
        ? {
            numer: pole_(akt, 'uchwala'),
            data: pole_(akt, 'data_uchwaly'),
            nazwa: pole_(akt, 'nazwa'),
            od: pole_(akt, 'data_wejscia_w_zycie') || undefined,
          }
        : undefined,
  };
}
