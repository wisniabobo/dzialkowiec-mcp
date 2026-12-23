import {
  type Obszar,
  obroc,
  obrocObszar,
  odleglosc,
  odlegloscObszarow,
  odsun,
  type Pierscien,
  type Punkt,
  pole,
  polePierscienia,
  prostokat,
  przedzialyPasa,
  ramkaObszaru,
  suma,
  uprosc,
} from '../geo/geometria.js';

/**
 * Skrzydło to prostokąt o zadanej głębokości traktu. Budynek składa się z jednego
 * skrzydła (klatkowiec, dom) albo kilku o wspólnej grupie (narożnik, podkowa, kwartał).
 */
export interface Skrzydlo {
  x: number;
  y: number;
  kat: number;
  dlugosc: number;
  glebokosc: number;
  grupa: number;
  /** Koniec, który zostaje na miejscu przy skracaniu: 0 = początek, 1 = koniec. */
  kotwica: 0 | 1;
  /** Plac manewrowy przy hali: po której stronie dłuższej ściany (1 = za głębokością, −1 = przed) i jak głęboki. */
  plac?: { strona: 1 | -1; glebokosc: number };
}

/** Plac przy dokach w tym samym układzie co rzut skrzydła. */
export function rzutPlacu(s: Skrzydlo): Pierscien | undefined {
  if (!s.plac) return undefined;
  const y0 = s.plac.strona === 1 ? s.y + s.glebokosc : s.y - s.plac.glebokosc;
  return prostokat(s.x, y0, s.x + s.dlugosc, y0 + s.plac.glebokosc).map((p) => obroc(p, s.kat, { x: s.x, y: s.y }));
}

export function rzutSkrzydla(s: Skrzydlo): Pierscien {
  const p0 = { x: s.x, y: s.y };
  return prostokat(s.x, s.y, s.x + s.dlugosc, s.y + s.glebokosc).map((p) => obroc(p, s.kat, p0));
}

/** Rzuty budynków: skrzydła tej samej grupy łączą się w jeden obrys. */
export function rzuty(skrzydla: Skrzydlo[]): Obszar[] {
  const grupy = new Map<number, Skrzydlo[]>();
  for (const s of skrzydla) grupy.set(s.grupa, [...(grupy.get(s.grupa) ?? []), s]);
  return [...grupy.values()].map((g) => {
    if (g.length === 1) return [rzutSkrzydla(g[0] as Skrzydlo)];
    // Domknięcie 1 m usuwa klinowe szczeliny na załamaniach obrysu.
    const razem = odsun(odsun(suma(g.map(rzutSkrzydla)), 1), -1);
    return razem.map((r) => uprosc(r, 0.05));
  });
}

export interface OpcjePaskow {
  kat: number;
  glebokosc: number;
  /** Odstęp między dłuższymi elewacjami [m]. */
  odstep: number;
  /** Odstęp między szczytami [m]. */
  odstepSzczytow: number;
  minDlugosc: number;
  maxDlugosc: number;
  /** Długość jest wielokrotnością modułu (segment, dom). */
  modul?: number;
  przesuniecie: number;
  /** Od którego końca liczyć i który koniec trzymać przy skracaniu. */
  kotwica: 0 | 1;
  /** Plac manewrowy wzdłuż budynku i teren, w którym musi się zmieścić. */
  plac?: { strona: 1 | -1; glebokosc: number; obszar: Obszar };
  /** Obszar dla ścian bez okien: szczyty mogą wejść w niego dalej niż elewacje z oknami, o tyle metrów. */
  slepySzczyt?: Obszar;
  wysuniecie?: number;
}

/** Równoległe budynki ustawione co `glebokosc + odstep`. */
export function paski(obszar: Obszar, o: OpcjePaskow): Skrzydlo[] {
  const q = obrocObszar(obszar, -o.kat);
  const slepy = o.slepySzczyt && obrocObszar(o.slepySzczyt, -o.kat);
  const naPlac = o.plac && obrocObszar(o.plac.obszar, -o.kat);
  const placPrzed = o.plac?.strona === -1 ? o.plac.glebokosc : 0;
  const b = ramkaObszaru(q);
  const wynik: Skrzydlo[] = [];
  let grupa = 0;
  for (let y = b.minY + o.przesuniecie; y + o.glebokosc <= b.maxY + 1e-6; y += o.glebokosc + o.odstep) {
    const dlaSlepych = slepy ? przedzialyPasa(slepy, y, o.glebokosc) : [];
    const pasPlacu =
      naPlac && o.plac ? przedzialyPasa(naPlac, placPrzed ? y - placPrzed : y + o.glebokosc, o.plac.glebokosc) : null;
    for (const [a0, c0] of wspolne(przedzialyPasa(q, y, o.glebokosc), pasPlacu)) {
      const s = dlaSlepych.find(([p, k]) => p <= a0 + 1e-6 && k >= c0 - 1e-6);
      const wys = o.wysuniecie ?? 1;
      const [a, c] = s ? [Math.max(s[0], a0 - wys), Math.min(s[1], c0 + wys)] : [a0, c0];
      const dostepne = c - a;
      if (dostepne < o.minDlugosc) continue;
      // Domy mają stałą długość, więc liczymy, ile się mieści. Bloki dzielimy dopiero, gdy są za długie.
      const sztukDokladnie = (dostepne + o.odstepSzczytow) / (o.maxDlugosc + o.odstepSzczytow);
      const sztuk = Math.max(1, o.modul ? Math.floor(sztukDokladnie + 1e-6) : Math.ceil(sztukDokladnie));
      let L = Math.min(o.maxDlugosc, (dostepne - (sztuk - 1) * o.odstepSzczytow) / sztuk);
      if (o.modul) L = Math.floor(L / o.modul + 1e-6) * o.modul;
      if (L < o.minDlugosc - 1e-6) continue;
      const zajete = sztuk * L + (sztuk - 1) * o.odstepSzczytow;
      const x0 = o.kotwica === 0 ? a : c - zajete;
      for (let i = 0; i < sztuk; i++) {
        const p = obroc({ x: x0 + i * (L + o.odstepSzczytow), y }, o.kat);
        wynik.push({
          ...p,
          kat: o.kat,
          dlugosc: L,
          glebokosc: o.glebokosc,
          grupa: grupa++,
          kotwica: o.kotwica,
          ...(o.plac ? { plac: { strona: o.plac.strona, glebokosc: o.plac.glebokosc } } : {}),
        });
      }
    }
  }
  return wynik;
}

/** Części wspólne dwóch zbiorów przedziałów; `null` oznacza brak ograniczenia. */
function wspolne(a: [number, number][], b: [number, number][] | null): [number, number][] {
  if (!b) return a;
  return a.flatMap(([p, k]) =>
    b.map(([r, s]): [number, number] => [Math.max(p, r), Math.min(k, s)]).filter(([x, y]) => y > x),
  );
}

/** Skrzydła wzdłuż krawędzi obszaru zabudowy: z nich powstają narożniki, podkowy i kwartały. */
export function skrzydlaPrzyKrawedziach(obszar: Obszar, glebokosc: number, minDlugosc: number): (Skrzydlo | null)[] {
  const obrys = [...obszar].sort((p, q) => polePierscienia(q) - polePierscienia(p))[0];
  if (!obrys) return [];
  const r = uprosc(obrys, 0.8);
  return r.map((a, i) => {
    const b = r[(i + 1) % r.length] as Punkt;
    if (odleglosc(a, b) < minDlugosc) return null;
    const kat = Math.atan2(b.y - a.y, b.x - a.x);
    const q = obrocObszar(obszar, -kat);
    const pa = obroc(a, -kat);
    const pb = obroc(b, -kat);
    let naj: [number, number] | null = null;
    // Uproszczenie obrysu może odsunąć krawędź o kilkadziesiąt centymetrów, stąd kilka prób.
    for (const dy of [0.02, 0.4, 0.8]) {
      for (const [p, s] of przedzialyPasa(q, pa.y + dy, glebokosc)) {
        const wspolne = Math.min(s, pb.x + glebokosc) - Math.max(p, pa.x - glebokosc);
        if (wspolne < minDlugosc) continue;
        const od = Math.max(p, pa.x - glebokosc);
        const doo = Math.min(s, pb.x + glebokosc);
        if (!naj || doo - od > naj[1] - naj[0]) naj = [od, doo];
      }
      if (naj) {
        const p = obroc({ x: naj[0], y: pa.y + dy }, kat);
        return { ...p, kat, dlugosc: naj[1] - naj[0], glebokosc, grupa: 0, kotwica: 0 as const };
      }
    }
    return null;
  });
}

/** Układy narożne, w podkowę i kwartałowe. Skrzydła naprzeciw siebie muszą zachować odstęp. */
export function ukladyObrzezne(obszar: Obszar, glebokosc: number, minDlugosc: number, odstep: number): Skrzydlo[][] {
  const s = skrzydlaPrzyKrawedziach(obszar, glebokosc, minDlugosc);
  const n = s.length;
  if (n < 2 || n > 24) return [];
  const wynik: Skrzydlo[][] = [];
  for (let ile = 2; ile <= Math.min(4, n); ile++) {
    for (let i = 0; i < n; i++) {
      if (ile === n && i > 0) break;
      const czesci: Skrzydlo[] = [];
      for (let k = 0; k < ile; k++) {
        const w = s[(i + k) % n];
        if (w) czesci.push({ ...w, kotwica: k === 0 ? 1 : 0 });
      }
      if (czesci.length < ile) continue;
      const obrysy = czesci.map((c) => [rzutSkrzydla(c)]);
      const stykaja = obrysy.every((o, k) => k === 0 || odlegloscObszarow(o, obrysy[k - 1] as Obszar) < 0.5);
      const naprzeciw = obrysy.every((o, k) =>
        obrysy.every(
          (p, m) =>
            Math.abs(k - m) < 2 || (ile === n && Math.abs(k - m) === n - 1) || odlegloscObszarow(o, p) >= odstep,
        ),
      );
      if (stykaja && naprzeciw && czystaBryla(czesci)) wynik.push(czesci);
    }
  }
  return wynik;
}

/** Bryła bez drobnych uskoków: przy skośnych granicach skrzydła potrafią złożyć się w poszarpany obrys. */
function czystaBryla(czesci: Skrzydlo[]): boolean {
  const r = rzuty(czesci)[0];
  if (r?.length !== 1) return false;
  const o = r[0] as Pierscien;
  return o.every((p, i) => odleglosc(p, o[(i + 1) % o.length] as Punkt) >= 6);
}

/**
 * Skraca układ do ułamka `f` łącznej długości. Oddzielne budynki kurczą się równomiernie,
 * a narożnik traci długość od wolnego końca, żeby zachować narożną formę.
 */
export function skroc(skrzydla: Skrzydlo[], f: number, minDlugosc: number, modul?: number): Skrzydlo[] {
  if (f >= 1) return skrzydla;
  const wspolna = skrzydla.length > 1 && skrzydla.every((s) => s.grupa === skrzydla[0]?.grupa);
  const nowe = (s: Skrzydlo, L: number): Skrzydlo | null => {
    const d = modul ? Math.floor(L / modul + 1e-6) * modul : L;
    if (d < minDlugosc - 1e-6) return null;
    if (s.kotwica === 0) return { ...s, dlugosc: d };
    const ubytek = s.dlugosc - d;
    return { ...s, x: s.x + ubytek * Math.cos(s.kat), y: s.y + ubytek * Math.sin(s.kat), dlugosc: d };
  };
  if (!wspolna) return skrzydla.map((s) => nowe(s, s.dlugosc * f)).filter((s): s is Skrzydlo => s !== null);

  const razem = skrzydla.reduce((a, s) => a + s.dlugosc, 0);
  let doUciecia = razem * (1 - f);
  const wynik: (Skrzydlo | null)[] = [...skrzydla];
  // Kolejność skracania: ostatnie skrzydło, pierwsze, przedostatnie…
  const kolejnosc: number[] = [];
  for (let a = 0, b = skrzydla.length - 1; a <= b; ) {
    kolejnosc.push(b--);
    if (a <= b) kolejnosc.push(a++);
  }
  for (const i of kolejnosc) {
    const s = wynik[i];
    if (!s || doUciecia <= 0) break;
    const zostaje = s.dlugosc - doUciecia;
    if (zostaje >= minDlugosc) {
      wynik[i] = nowe(s, zostaje);
      doUciecia = 0;
    } else {
      doUciecia -= s.dlugosc;
      wynik[i] = null;
    }
  }
  return wynik.filter((s): s is Skrzydlo => s !== null);
}

/** Główne kierunki działki (modulo 90°), od najdłuższych boków. */
export function kierunki(obrys: Obszar, ile = 3): number[] {
  const kosze: { kat: number; waga: number }[] = [];
  for (const r of obrys)
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Punkt;
      const b = r[(i + 1) % r.length] as Punkt;
      const L = odleglosc(a, b);
      if (L < 3) continue;
      const kat = ((Math.atan2(b.y - a.y, b.x - a.x) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
      const k = kosze.find((q) => {
        const d = Math.abs(q.kat - kat);
        return Math.min(d, Math.PI / 2 - d) < (6 * Math.PI) / 180;
      });
      if (k) k.waga += L;
      else kosze.push({ kat, waga: L });
    }
  return kosze
    .sort((p, q) => q.waga - p.waga)
    .slice(0, ile)
    .map((k) => k.kat);
}

export const poleUkladu = (skrzydla: Skrzydlo[]): number => rzuty(skrzydla).reduce((s, r) => s + pole(r), 0);
