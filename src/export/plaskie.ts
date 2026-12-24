import type { Analiza } from '../analiza.js';
import type { Wariant } from '../engine/typy.js';
import { doPuwg } from '../geo/dzialka.js';
import type { Obszar, Pierscien } from '../geo/geometria.js';
import { zPuwg92 } from '../geo/puwg.js';
import { zastrzezenie } from '../tools/podpis.js';

/** GeoJSON w WGS 84 (zgodnie z RFC 7946), do QGIS i map internetowych. */
export function geojson(a: Analiza, w: Wariant | undefined, podpis = zastrzezenie()): string {
  const d = a.wynik.dzialka;
  const pierscien = (r: Pierscien) => {
    const p = r.map((q) => {
      const g = zPuwg92(doPuwg(d, q));
      return [Number(g.dlugosc.toFixed(7)), Number(g.szerokosc.toFixed(7))];
    });
    return [...p, p[0]];
  };
  const obiekt = (rodzaj: string, r: Pierscien, wlasnosci: Record<string, unknown> = {}) => ({
    type: 'Feature',
    properties: { rodzaj, ...wlasnosci },
    geometry: { type: 'Polygon', coordinates: [pierscien(r)] },
  });
  const wiele = (rodzaj: string, o: Obszar | undefined, wl: Record<string, unknown> = {}) =>
    (o ?? []).map((r) => obiekt(rodzaj, r, wl));
  const t = w?.teren;
  return JSON.stringify({
    type: 'FeatureCollection',
    name: `dzialkowiec ${a.id}`,
    zastrzezenie: podpis,
    features: [
      ...wiele('dzialka', d.obrys, {
        id: a.teren.nazwa,
        powierzchnia_m2: Math.round(d.powierzchnia),
      }),
      ...wiele('obszar_zabudowy', a.wynik.obszarZabudowy),
      ...(a.wynik.istniejace?.budynki ?? []).flatMap((b) =>
        wiele('budynek_istniejacy', b.rzut, { opis: b.opis, kondygnacje: b.kondygnacje, zostaje: b.zostaje }),
      ),
      ...(w?.bryly ?? []).map((b) =>
        obiekt('budynek', b.rzut, {
          kondygnacje: b.kondygnacje,
          wysokosc_m: b.wysokosc,
          ...(b.dach ? { dach_stopnie: b.dach.kat, okap_m: b.dach.okap, poddasze: b.dach.poddasze } : {}),
        }),
      ),
      ...(t?.parkingi ?? []).flatMap((g) => [
        ...g.stanowiska.map((s) => obiekt('miejsce_postojowe', s)),
        obiekt('droga_manewrowa', g.manewrowa),
      ]),
      ...wiele('dojazd', t?.dojazdy),
      ...wiele('dojscie', t?.dojscia),
      ...wiele('garaz_podziemny', t?.garaz?.obrys, { poziomy: t?.garaz?.poziomy }),
      ...(t?.placZabaw ? [obiekt('plac_zabaw', t.placZabaw)] : []),
      ...(t?.odpady ? [obiekt('odpady', t.odpady)] : []),
    ],
  });
}

/** Zestawienie wariantów dla Excela: średnik, przecinek dziesiętny i BOM, żeby polskie znaki się nie rozsypały. */
export function csv(a: Analiza, podpis = zastrzezenie()): string {
  const l = (v: number, m = 0) => v.toFixed(m).replace('.', ',');
  const c = a.wynik;
  const wiersze: (string | number)[][] = [
    ['Działka', ...c.warianty.map(() => a.teren.nazwa)],
    ['Wariant', ...c.warianty.map((w) => `${w.id} ${w.nazwa}`)],
  ];
  const dodaj = (nazwa: string, f: (w: Wariant) => string) => wiersze.push([nazwa, ...c.warianty.map(f)]);
  dodaj('Powierzchnia terenu [m²]', () => l(c.dzialka.powierzchnia));
  dodaj('PUM [m²]', (w) => l(w.powierzchnie.pum));
  dodaj('Usługi [m²]', (w) => l(w.powierzchnie.uslugi));
  dodaj('Liczba mieszkań lub domów', (w) => String(w.mieszkania));
  dodaj('Budynki', (w) => String(w.bryly.length));
  dodaj('Kondygnacje nadziemne', (w) => String(w.bryly[0]?.kondygnacje ?? 0));
  dodaj('Wysokość [m]', (w) => l(w.bryly[0]?.wysokosc ?? 0, 1));
  dodaj('Dach', (w) => {
    const d = w.bryly[0]?.dach;
    return d ? `${l(d.kat)}°, okap ${l(d.okap, 1)} m${d.poddasze ? ', poddasze użytkowe' : ''}` : 'płaski';
  });
  dodaj('Powierzchnia zabudowy [m²]', (w) => l(w.powierzchnie.zabudowy));
  dodaj('Powierzchnia całkowita nadziemna [m²]', (w) => l(w.powierzchnie.calkowita));
  dodaj('  ściany zewnętrzne [m²]', (w) => l(w.powierzchnie.scianyZewnetrzne));
  dodaj('  klatki, windy, wejścia [m²]', (w) => l(w.powierzchnie.komunikacja));
  dodaj('  rowerownia i pomieszczenia techniczne [m²]', (w) => l(w.powierzchnie.pomocnicze));
  dodaj('  ściany wewnętrzne i szachty [m²]', (w) => l(w.powierzchnie.przegrody));
  dodaj('  poddasze pod niskimi skosami [m²]', (w) => l(w.powierzchnie.skosy));
  dodaj('PUM / powierzchnia całkowita', (w) => l(w.powierzchnie.pum / w.powierzchnie.calkowita, 3));
  dodaj('Intensywność nadziemna', (w) => l(w.intensywnosc, 2));
  dodaj('Udział zabudowy [%]', (w) => l(w.udzialZabudowy * 100, 1));
  dodaj('Zieleń [%]', (w) => l(w.zielen * 100, 1));
  dodaj('Miejsca postojowe wymagane', (w) => String(w.stanowiska.wymagane));
  dodaj('Miejsca na terenie', (w) => String(w.stanowiska.naziemne));
  dodaj('Miejsca w garażu', (w) => String(w.stanowiska.podziemne));
  dodaj('Co ogranicza', (w) => w.ogranicza);
  wiersze.push([], ['Założenia i limity']);
  for (const p of c.parametry) wiersze.push([p.nazwa, p.tekst, p.pochodzenie]);
  wiersze.push([], [podpis]);
  const pole = (v: string | number) => {
    const s = String(v);
    // Wartość zaczynająca się od znaku formuły Excel mógłby wykonać.
    const b = /^[=+@\t]/.test(s) ? `'${s}` : s;
    return /[;"\n]/.test(b) ? `"${b.replaceAll('"', '""')}"` : b;
  };
  return `\uFEFF${wiersze.map((w) => w.map(pole).join(';')).join('\r\n')}\r\n`;
}
