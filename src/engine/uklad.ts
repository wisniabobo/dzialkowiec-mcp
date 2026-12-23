import {
  type Obszar,
  obroc,
  obrocObszar,
  odleglosc,
  odlegloscObszarow,
  odlegloscOdBrzegu,
  type Pierscien,
  type Punkt,
  pole,
  polePierscienia,
  prostokat,
  przedzialyPasa,
  ramkaObszaru,
  roznica,
  uprosc,
  wewnatrz,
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
  /** Najkrótsze skrzydło budynku załamanego, przy którym narożnik jest jeszcze cały [m]. */
  min?: number;
  /** O ile cofnąć początek i koniec skrzydła, gdy zniknie skrzydło obok, żeby nie wyszło poza skośną granicę [m]. */
  bezSasiada?: [number, number];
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

/** Rzuty budynków: skrzydła tej samej grupy tworzą jeden załamany budynek. */
export function rzuty(skrzydla: Skrzydlo[]): Obszar[] {
  const grupy = new Map<number, Skrzydlo[]>();
  for (const s of skrzydla) grupy.set(s.grupa, [...(grupy.get(s.grupa) ?? []), s]);
  return [...grupy.values()].map((g) => [g.length === 1 ? rzutSkrzydla(g[0] as Skrzydlo) : obrysZalamany(g)]);
}

/** Punkt skrzydła: `t` metrów wzdłuż ściany zewnętrznej i `w` metrów w głąb budynku. */
const naSkrzydle = (s: Skrzydlo, t: number, w: number): Punkt =>
  obroc({ x: s.x + t, y: s.y + w }, s.kat, { x: s.x, y: s.y });

/** Punkt przecięcia prostych a–b i c–d; brak, gdy są prawie równoległe. */
function przetnij(a: Punkt, b: Punkt, c: Punkt, d: Punkt): Punkt | undefined {
  const [ux, uy, vx, vy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const m = ux * vy - uy * vx;
  if (Math.abs(m) < 0.05 * Math.hypot(ux, uy) * Math.hypot(vx, vy)) return undefined;
  const t = ((c.x - a.x) * vy - (c.y - a.y) * vx) / m;
  return { x: a.x + ux * t, y: a.y + uy * t };
}

/** Obrys kolejnych skrzydeł: ich ściany zewnętrzne i wewnętrzne są przedłużone do wspólnych narożników. */
function obrysZalamany(s: Skrzydlo[]): Pierscien {
  const sciana = (w: (q: Skrzydlo) => number): Punkt[] => {
    const [pierwsze, ostatnie] = [s[0], s.at(-1)] as [Skrzydlo, Skrzydlo];
    const naroza = s.slice(1).map((b, i) => {
      const a = s[i] as Skrzydlo;
      const x = przetnij(
        naSkrzydle(a, 0, w(a)),
        naSkrzydle(a, a.dlugosc, w(a)),
        naSkrzydle(b, 0, w(b)),
        naSkrzydle(b, b.dlugosc, w(b)),
      );
      return x ?? naSkrzydle(b, 0, w(b));
    });
    return [naSkrzydle(pierwsze, 0, w(pierwsze)), ...naroza, naSkrzydle(ostatnie, ostatnie.dlugosc, w(ostatnie))];
  };
  return [...sciana(() => 0), ...sciana((q) => q.glebokosc).reverse()];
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
}

/** Równoległe budynki ustawione co `glebokosc + odstep`. */
export function paski(obszar: Obszar, o: OpcjePaskow): Skrzydlo[] {
  const q = obrocObszar(obszar, -o.kat);
  const naPlac = o.plac && obrocObszar(o.plac.obszar, -o.kat);
  const placPrzed = o.plac?.strona === -1 ? o.plac.glebokosc : 0;
  const b = ramkaObszaru(q);
  const wynik: Skrzydlo[] = [];
  let grupa = 0;
  for (let y = b.minY + o.przesuniecie; y + o.glebokosc <= b.maxY + 1e-6; y += o.glebokosc + o.odstep) {
    const pasPlacu =
      naPlac && o.plac ? przedzialyPasa(naPlac, placPrzed ? y - placPrzed : y + o.glebokosc, o.plac.glebokosc) : null;
    // Działka o nieregularnym kształcie dzieli rząd na kawałki; budynki w nich też muszą zachować odstęp.
    let koniec = Number.NEGATIVE_INFINITY;
    for (const [od, c] of wspolne(przedzialyPasa(q, y, o.glebokosc), pasPlacu)) {
      const a = Math.max(od, koniec + o.odstepSzczytow);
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
      koniec = x0 + zajete;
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

/** Najkrótsza krawędź obszaru, wzdłuż której warto stawiać skrzydło, i najkrótsza prosta ściana za narożnikiem [m]. */
const MIN_KRAWEDZ = 12;
const ZA_NAROZEM = 8;
/** Najostrzejszy narożnik budynku: 65°. */
const MAKS_SKRET = (115 * Math.PI) / 180;

/** Budynki narożne, w podkowę i załamane wzdłuż ulicy. Skrzydła naprzeciw siebie zachowują `odstep`. */
export function ukladyObrzezne(obszar: Obszar, glebokosc: number, odstep: number): Skrzydlo[][] {
  const obrys = [...obszar].sort((p, q) => polePierscienia(q) - polePierscienia(p))[0];
  if (!obrys) return [];
  const r = uprosc(obrys, 0.8);
  // Krótkie ścięcia i łuki między długimi krawędziami pomijamy: ściany i tak spotkają się za nimi.
  const krawedzie = r
    .map((a, i): [Punkt, Punkt] => [a, r[(i + 1) % r.length] as Punkt])
    .filter(([a, b]) => odleglosc(a, b) >= MIN_KRAWEDZ);
  const n = krawedzie.length;
  if (n < 2 || n > 30) return [];
  const wynik: Skrzydlo[][] = [];
  for (let ile = 2; ile <= Math.min(4, n); ile++)
    for (let i = 0; i < n; i++) {
      const lancuch = Array.from({ length: ile }, (_, k) => krawedzie[(i + k) % n] as [Punkt, Punkt]);
      // Uproszczenie obrysu przesuwa krawędź o kilkadziesiąt centymetrów, stąd kilka prób.
      for (const dy of [0.02, 0.4, 0.8]) {
        const s = zalamany(obszar, lancuch, glebokosc, odstep, dy);
        if (!s) continue;
        wynik.push(s);
        break;
      }
    }
  return wynik;
}

/** Jeden budynek wzdłuż kolejnych krawędzi, odsunięty od nich o `dy` do środka. */
function zalamany(
  obszar: Obszar,
  krawedzie: [Punkt, Punkt][],
  glebokosc: number,
  odstep: number,
  dy: number,
): Skrzydlo[] | null {
  const proste = krawedzie.map(([a, b]) => {
    const kat = Math.atan2(b.y - a.y, b.x - a.x);
    const p = { x: a.x - Math.sin(kat) * dy, y: a.y + Math.cos(kat) * dy };
    return { kat, L: odleglosc(a, b), p, k: { x: p.x + Math.cos(kat), y: p.y + Math.sin(kat) } };
  });
  type Prosta = (typeof proste)[number];
  /** Położenie punktu wzdłuż prostej, licząc od jej początku. */
  const wzdluz = (q: Prosta, x: Punkt) => (x.x - q.p.x) * Math.cos(q.kat) + (x.y - q.p.y) * Math.sin(q.kat);
  const naroza: { x: Punkt; zapas: number; skos: number }[] = [];
  for (const [i, b] of proste.slice(1).entries()) {
    const a = proste[i] as Prosta;
    const skret = Math.atan2(Math.sin(b.kat - a.kat), Math.cos(b.kat - a.kat));
    const x = Math.abs(skret) <= MAKS_SKRET ? przetnij(a.p, a.k, b.p, b.k) : undefined;
    if (!x) return null;
    // W narożniku wypukłym ściana wewnętrzna jest krótsza od zewnętrznej o tyle:
    // W ostrym narożniku granica ucieka spod końca skrzydła, które zostało samo.
    const skos = skret > Math.PI / 2 ? -glebokosc / Math.tan(skret) : 0;
    naroza.push({ x, zapas: Math.max(0, glebokosc * Math.tan(skret / 2)), skos });
  }
  /** Dokąd skrzydło może sięgnąć wolnym końcem, nie wychodząc poza obszar. */
  const zasieg = (q: Prosta): [number, number] | undefined => {
    const y = obroc(q.p, -q.kat);
    return przedzialyPasa(obrocObszar(obszar, -q.kat), y.y, glebokosc)
      .map(([p, k]): [number, number] => [p - y.x, k - y.x])
      .sort((p, k) => czesc(k, q.L) - czesc(p, q.L))[0];
  };
  const czesc = ([p, k]: [number, number], L: number) => Math.min(k, L) - Math.max(p, 0);
  const skrzydla: Skrzydlo[] = [];
  for (const [i, q] of proste.entries()) {
    const [przed, za] = [naroza[i - 1], naroza[i]];
    const wolny = przed && za ? undefined : zasieg(q);
    const od = przed ? wzdluz(q, przed.x) : wolny?.[0];
    const doo = za ? wzdluz(q, za.x) : wolny?.[1];
    const min = (przed?.zapas ?? 0) + (za?.zapas ?? 0) + ZA_NAROZEM;
    if (od === undefined || doo === undefined || doo - od < min) return null;
    skrzydla.push({
      x: q.p.x + Math.cos(q.kat) * od,
      y: q.p.y + Math.sin(q.kat) * od,
      kat: q.kat,
      dlugosc: doo - od,
      glebokosc,
      grupa: 0,
      kotwica: i === 0 ? 1 : 0,
      min,
      bezSasiada: [przed?.skos ?? 0, za?.skos ?? 0],
    });
  }
  const daleko = skrzydla.every((a, i) =>
    skrzydla.every((b, k) => k - i < 2 || odlegloscObszarow([rzutSkrzydla(a)], [rzutSkrzydla(b)]) >= odstep),
  );
  return daleko && miesciSie(obrysZalamany(skrzydla), obszar) ? skrzydla : null;
}

/** Czy cały obrys leży w obszarze (z dokładnością do 1,5 cm) i nie ma ścian krótszych niż 6 m. */
const miesciSie = (o: Pierscien, obszar: Obszar): boolean =>
  o.every(
    (p, i) =>
      odleglosc(p, o[(i + 1) % o.length] as Punkt) >= 6 &&
      (wewnatrz(p, obszar) || odlegloscOdBrzegu(p, obszar) < 0.015),
  ) && pole(roznica([o], obszar)) < 0.2;

/**
 * Skraca układ do ułamka `f` łącznej długości. Oddzielne budynki kurczą się równomiernie,
 * a narożnik traci długość od wolnego końca, żeby zachować narożną formę.
 */
export function skroc(skrzydla: Skrzydlo[], f: number, minDlugosc: number, modul?: number): Skrzydlo[] {
  if (f >= 1) return skrzydla;
  const wspolna = skrzydla.length > 1 && skrzydla.every((s) => s.grupa === skrzydla[0]?.grupa);
  const nowe = (s: Skrzydlo, L: number): Skrzydlo | null => {
    const d = modul ? Math.floor(L / modul + 1e-6) * modul : L;
    if (d < (s.min ?? minDlugosc) - 1e-6) return null;
    if (s.kotwica === 0) return { ...s, dlugosc: d };
    const ubytek = s.dlugosc - d;
    return { ...s, x: s.x + ubytek * Math.cos(s.kat), y: s.y + ubytek * Math.sin(s.kat), dlugosc: d };
  };
  if (!wspolna) return skrzydla.map((s) => nowe(s, s.dlugosc * f)).filter((s): s is Skrzydlo => s !== null);

  const razem = skrzydla.reduce((a, s) => a + s.dlugosc, 0);
  let doUciecia = razem * (1 - f);
  const wynik: (Skrzydlo | null)[] = skrzydla.map((s) => ({ ...s }));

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
    if (zostaje >= (s.min ?? minDlugosc)) {
      wynik[i] = nowe(s, zostaje);
      doUciecia = 0;
    } else {
      doUciecia -= s.dlugosc;
      wynik[i] = null;
    }
  }
  const zostaly = wynik.filter((s): s is Skrzydlo => s !== null);
  // Skrzydła znikają od końców, więc wolny koniec może mieć tylko pierwsze i ostatnie z tych, które zostały.
  const [pierwsze, ostatnie] = [zostaly[0], zostaly.at(-1)];
  if (pierwsze && wynik[0] === null) {
    const m = pierwsze.bezSasiada?.[0] ?? 0;
    pierwsze.x += m * Math.cos(pierwsze.kat);
    pierwsze.y += m * Math.sin(pierwsze.kat);
    pierwsze.dlugosc -= m;
  }
  if (ostatnie && wynik.at(-1) === null) ostatnie.dlugosc -= ostatnie.bezSasiada?.[1] ?? 0;
  return zostaly;
}

/** Główne kierunki działki (modulo 90°), od najdłuższych boków. */
export function kierunki(obrys: Obszar, ile = 3): number[] {
  const kosze: { kat: number; waga: number; najdluzszy: number }[] = [];
  for (const r of obrys)
    for (let i = 0; i < r.length; i++) {
      const a = r[i] as Punkt;
      const b = r[(i + 1) % r.length] as Punkt;
      const L = odleglosc(a, b);
      if (L < 3) continue;
      const kat = ((Math.atan2(b.y - a.y, b.x - a.x) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2);
      const k = kosze.find((q) => {
        const d = Math.abs(q.kat - kat);
        return Math.min(d, Math.PI / 2 - d) < (4 * Math.PI) / 180;
      });
      if (!k) kosze.push({ kat, waga: L, najdluzszy: L });
      else {
        k.waga += L;
        // Budynek staje równo z najdłuższym bokiem, a nie z pierwszym, który ma podobny kierunek.
        if (L > k.najdluzszy) Object.assign(k, { kat, najdluzszy: L });
      }
    }
  return kosze
    .sort((p, q) => q.waga - p.waga)
    .slice(0, ile)
    .map((k) => k.kat);
}

export const poleUkladu = (skrzydla: Skrzydlo[]): number => rzuty(skrzydla).reduce((s, r) => s + pole(r), 0);
