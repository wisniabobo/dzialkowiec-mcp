import type { Dzialka } from '../geo/dzialka.js';
import { type Pierscien, type Punkt, pole, przeciecie, ramka, uprosc } from '../geo/geometria.js';
import { rozpoznajUklad } from '../geo/puwg.js';
import type { ElementCad, RysunekCad } from './rysunek.js';

/** Budynki odczytane z rysunku architekta, w układzie lokalnym działki. */
export interface ProjektZDxf {
  budynki: Pierscien[];
  /** Układ współrzędnych rozpoznany w pliku. */
  uklad: string;
  warstwy: string[];
  /** Liczba kondygnacji odczytana z wysokości bryły, jeśli rysunek ją ma. */
  kondygnacje?: number;
}

const BUDYNEK = /bud|build|obrys|mur|wall|proj/i;
const NIE_BUDYNEK = /s[aą]siad|istn|exist|kond|gran|dzia[lł]|zagosp|opis|text|wymiar|dim/i;
const MIN_RZUT = 35;

export class BladProjektu extends Error {}

/**
 * Znajduje obrysy budynków: zamknięte polilinie na warstwie wskazanej przez użytkownika albo o nazwie
 * typowej dla budynków. Zamiast zgadywać, przy wątpliwościach wypisuje warstwy do wyboru.
 */
export function odczytajProjekt(r: RysunekCad, d: Dzialka, warstwa?: string): ProjektZDxf {
  type Zamknieta = Extract<ElementCad, { t: 'linia' }>;
  const zamkniete = r.elementy.filter(
    (e): e is Zamknieta => e.t === 'linia' && e.p.length >= 3 && (e.zamknieta || domknieta(e.p)),
  );
  const nazwy = [...new Set(zamkniete.map((e) => e.w))];
  const lista = nazwy.slice(0, 20).join(', ') || 'brak';
  const pasuje = (w: string) =>
    warstwa ? w.toLowerCase().includes(warstwa.toLowerCase()) : BUDYNEK.test(w) && !NIE_BUDYNEK.test(w);
  const kandydaci = zamkniete.filter((e) => pasuje(e.w));
  if (!kandydaci.length)
    throw new BladProjektu(
      `nie wiem, która warstwa to budynek. Warstwy z zamkniętymi obrysami: ${lista}. Podaj jedną z nich w polu „warstwa”`,
    );

  const [x, y] = (kandydaci[0] as Zamknieta).p[0] as [number, number];
  const uklad = rozpoznajUklad({ x, y });
  if (!uklad)
    throw new BladProjektu(
      'rysunek nie ma współrzędnych geodezyjnych. Zapisz go w PL-2000 (tak jak mapa do celów projektowych) albo w PUWG 1992',
    );
  const lokalne = kandydaci
    .map((e) => ({
      h: e.h,
      r: naLewoLokalnie(
        e.p.map(([a, b]) => {
          const q = uklad.na92({ x: a, y: b });
          return { x: q.x - d.poczatek.x, y: q.y - d.poczatek.y };
        }),
      ),
    }))
    .filter((e) => pole([e.r]) >= MIN_RZUT && pole([e.r]) < d.powierzchnia * 0.98)
    .sort((a, b) => pole([b.r]) - pole([a.r]));
  const naDzialce = lokalne.filter((e) => pole(przeciecie([e.r], d.obrys)) > 0.5 * pole([e.r]));
  if (!naDzialce.length) {
    const p = lokalne[0]?.r[0];
    const b = ramka(d.obrys.flat());
    const daleko = p ? Math.round(Math.hypot(p.x - (b.minX + b.maxX) / 2, p.y - (b.minY + b.maxY) / 2)) : 0;
    throw new BladProjektu(
      p
        ? `budynki z rysunku leżą ok. ${daleko} m od tej działki (układ ${uklad.nazwa}). Sprawdź, czy to właściwa działka i układ`
        : `na wskazanych warstwach nie ma obrysu większego niż ${MIN_RZUT} m². Warstwy: ${lista}`,
    );
  }
  // Ten sam obrys bywa narysowany na kilku kondygnacjach albo warstwach.
  const budynki: Pierscien[] = [];
  for (const e of naDzialce)
    if (budynki.every((q) => pole(przeciecie([q], [e.r])) < 0.5 * pole([e.r]))) budynki.push(uprosc(e.r, 0.05));
  const wysokosc = Math.max(0, ...naDzialce.map((e) => e.h ?? 0));
  return {
    budynki,
    uklad: uklad.nazwa,
    warstwy: [...new Set(kandydaci.map((e) => e.w))],
    ...(wysokosc > 3 ? { kondygnacje: Math.max(1, Math.round((wysokosc - 1) / 3)) } : {}),
  };
}

const domknieta = (p: [number, number][]): boolean => {
  const [a, b] = [p[0], p.at(-1)] as [[number, number], [number, number]];
  return p.length > 3 && Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01;
};
function naLewoLokalnie(r: Punkt[]): Pierscien {
  const bez =
    r.length > 3 &&
    Math.hypot((r[0] as Punkt).x - (r.at(-1) as Punkt).x, (r[0] as Punkt).y - (r.at(-1) as Punkt).y) < 0.01
      ? r.slice(0, -1)
      : r;
  const s = bez.reduce((q, p, i) => {
    const n = bez[(i + 1) % bez.length] as Punkt;
    return q + p.x * n.y - n.x * p.y;
  }, 0);
  return s < 0 ? [...bez].reverse() : bez;
}
