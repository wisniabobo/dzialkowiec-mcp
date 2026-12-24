import type { Analiza } from '../analiza.js';
import type { StojacyBudynek } from '../engine/istniejace.js';
import type { BudynekSasiada, OsDrogi, Wariant } from '../engine/typy.js';
import type { Dzialka } from '../geo/dzialka.js';
import {
  type Obszar,
  odleglosc,
  odlegloscOdOdcinka,
  type Pierscien,
  type Prostokat,
  type Punkt,
  przytnijLinie,
  punktWewnetrzny,
  ramka,
} from '../geo/geometria.js';

/** Barwy jak na polskiej mapie zasadniczej i rysunku planu: czerń linii, czerwień ustaleń, zieleń terenu. */
export const BARWY = {
  tlo: '#ffffff',
  tusz: '#15191c',
  szary: '#8a939b',
  sasiad: '#eceff1',
  droga: '#e4e7ea',
  jezdnia: '#cfd4d9',
  chodnik: '#eef0f2',
  zielen: '#dcebd0',
  drzewo: '#7fa867',
  czerwien: '#d11f2f',
  plac: '#f3cf8e',
  woda: '#2f7fb8',
} as const;

const RZYMSKIE: [number, string][] = [
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
];
/** Na mapach w Polsce liczbę kondygnacji podaje się cyframi rzymskimi. */
export const rzymska = (n: number): string => {
  let s = '';
  let r = n;
  for (const [v, z] of RZYMSKIE)
    while (r >= v) {
      s += z;
      r -= v;
    }
  return s;
};

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const f = (v: number) => (Math.round(v * 10) / 10).toString();
const pl = (v: number, m = 1) => v.toLocaleString('pl-PL', { maximumFractionDigits: m });

export interface OpcjeRzutu {
  szerokosc?: number;
  /** Ile metrów otoczenia pokazać wokół działki. */
  margines?: number;
  /** Dokładny kadr w metrach; potrzebny, gdy rysunek ma mieć zadaną skalę na papierze. */
  okno?: Prostokat;
  tytul?: string;
  wariant?: Wariant;
  obszarZabudowy?: Obszar;
  budynki?: BudynekSasiada[];
  drogi?: OsDrogi[];
  /** To, co już stoi na działce: budynki, które zostają, i te do rozbiórki. */
  istniejace?: StojacyBudynek[];
  /** Obrys całej działki, gdy koncepcja obejmuje tylko jej część leżącą w jednym terenie planu. */
  cala?: Obszar;
  /** Linie zabudowy z rysunku planu. */
  linie?: Punkt[][];
  legenda?: boolean;
  /** Litery i długości boków; na małych rysunkach są nieczytelne. */
  podpisy?: boolean;
}

/** Rysunek wariantu razem ze wszystkim, co wiadomo o działce: otoczeniem, zabudową zastaną i liniami z planu. */
export const rzutAnalizy = (a: Pick<Analiza, 'wynik' | 'teren' | 'parametry'>, numer = 0, o: OpcjeRzutu = {}): string =>
  rysujRzut(a.wynik.dzialka, {
    wariant: a.wynik.warianty[numer],
    obszarZabudowy: a.wynik.obszarZabudowy,
    budynki: a.teren.osm?.budynki,
    drogi: a.teren.osm?.drogi,
    istniejace: a.wynik.istniejace?.budynki,
    linie: a.parametry.ustalenia.strefa?.linie.map((l) => l.punkty),
    ...(a.wynik.dzialka.powierzchnia < 0.985 * a.teren.dzialka.powierzchnia ? { cala: a.teren.dzialka.obrys } : {}),
    ...o,
  });

export function rysujRzut(d: Dzialka, o: OpcjeRzutu = {}): string {
  const W = o.szerokosc ?? 900;
  const b = ramka((o.cala ?? d.obrys).flat());
  const m = o.margines ?? Math.max(12, Math.min(30, Math.max(b.maxX - b.minX, b.maxY - b.minY) * 0.22));
  const x0 = o.okno?.minX ?? b.minX - m;
  const y1 = o.okno?.maxY ?? b.maxY + m;
  const szer = o.okno ? o.okno.maxX - o.okno.minX : b.maxX - b.minX + 2 * m;
  const wys = o.okno ? o.okno.maxY - o.okno.minY : b.maxY - b.minY + 2 * m;
  const s = W / szer;
  const H = Math.round(wys * s);
  const stopka = o.legenda === false ? 0 : 46;
  const X = (p: Punkt) => (p.x - x0) * s;
  const Y = (p: Punkt) => (y1 - p.y) * s;
  const sciezka = (obs: Obszar) => obs.map((r) => `M${r.map((p) => `${f(X(p))} ${f(Y(p))}`).join('L')}Z`).join('');
  const linia = (l: Punkt[]) => `M${l.map((p) => `${f(X(p))} ${f(Y(p))}`).join('L')}`;
  /** Tylko to, co wchodzi w kadr: reszty i tak nie widać, a rasteryzator wywraca się na kształtach daleko poza nim. */
  const wKadrze = (l: Punkt[], zapas = 0): boolean => {
    const r = ramka(l);
    return r.maxX > x0 - zapas && r.minX < x0 + szer + zapas && r.maxY > y1 - wys - zapas && r.minY < y1 + zapas;
  };
  const kadr = { minX: x0 - 10, maxX: x0 + szer + 10, minY: y1 - wys - 10, maxY: y1 + 10 };
  const drogi = (o.drogi ?? []).filter((r) => wKadrze(r.linia, 3));
  const c: string[] = [];
  const tekst = (p: { x: number; y: number }, t: string, r: number, extra = '') =>
    `<text x="${f(p.x)}" y="${f(p.y)}" font-size="${r}" text-anchor="middle" dominant-baseline="central" ${extra}>${esc(t)}</text>`;
  const pismo = Math.max(10, Math.min(15, W / 64));
  /** Bramy dokowe: krótkie grube kreski co 5 m na ścianie wspólnej hali i placu. */
  const doki = (hala: Pierscien, plac: Pierscien): string[] => {
    for (const [i, a] of hala.entries()) {
      const b = hala[(i + 1) % hala.length] as Punkt;
      const L = odleglosc(a, b);
      if (L < 15 || Math.max(doBrzegu(a, plac), doBrzegu(b, plac)) > 0.5) continue;
      const ile = Math.floor((L - 4) / 5);
      return Array.from({ length: ile }, (_, k) => {
        const [t0, t1] = [(2 + k * 5 + 1) / L, (2 + k * 5 + 4) / L];
        const [p, q] = [t0, t1].map((t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) as [Punkt, Punkt];
        return `<path d="M${f(X(p))} ${f(Y(p))}L${f(X(q))} ${f(Y(q))}" stroke="${BARWY.tusz}" stroke-width="4.5"/>`;
      });
    }
    return [];
  };

  // Otoczenie
  for (const l of drogi.flatMap((r) => przytnijLinie(r.linia, kadr)))
    c.push(
      `<path d="${linia(l)}" fill="none" stroke="${BARWY.droga}" stroke-width="${f(6 * s)}" stroke-linecap="round" stroke-linejoin="round"/>`,
    );
  for (const r of drogi) {
    const p = najdluzszyWidoczny(r.linia, { x0, y1, szer, wys });
    if (!r.nazwa || !p) continue;
    const a = (-Math.atan2(p.b.y - p.a.y, p.b.x - p.a.x) * 180) / Math.PI;
    const kat = a > 90 ? a - 180 : a < -90 ? a + 180 : a;
    const q = { x: (X(p.a) + X(p.b)) / 2, y: (Y(p.a) + Y(p.b)) / 2 };
    c.push(tekst(q, r.nazwa, pismo * 0.95, `fill="${BARWY.szary}" transform="rotate(${f(kat)} ${f(q.x)} ${f(q.y)})"`));
  }
  for (const n of (o.budynki ?? []).filter((x) => wKadrze(x.rzut.flat())))
    c.push(`<path d="${sciezka(n.rzut)}" fill="${BARWY.sasiad}" stroke="${BARWY.szary}" stroke-width="0.8"/>`);

  // Działka
  const w = o.wariant;
  if (o.cala) c.push(`<path d="${sciezka(o.cala)}" fill="#f1efe6" fill-rule="evenodd"/>`);
  c.push(`<path d="${sciezka(d.obrys)}" fill="${w ? BARWY.zielen : '#f7f9f5'}" fill-rule="evenodd"/>`);
  if (w) {
    const t = w.teren;
    for (const p of t.drzewa)
      c.push(
        `<circle cx="${f(X(p))}" cy="${f(Y(p))}" r="${f(2.1 * s)}" fill="${BARWY.drzewo}" fill-opacity=".38" stroke="${BARWY.drzewo}" stroke-width=".8"/><circle cx="${f(X(p))}" cy="${f(Y(p))}" r="1.1" fill="#4f7a3a"/>`,
      );
    c.push(`<path d="${sciezka(t.dojscia)}" fill="${BARWY.chodnik}" stroke="#c9ced3" stroke-width=".5"/>`);
    c.push(`<path d="${sciezka(t.dojazdy)}" fill="${BARWY.jezdnia}"/>`);
    for (const q of w.bryly) {
      if (!q.plac) continue;
      const p = punktWewnetrzny([q.plac]);
      const r = ramka(q.plac);
      c.push(`<path d="${sciezka([q.plac])}" fill="${BARWY.jezdnia}"/>`, ...doki(q.rzut, q.plac));
      if (
        Math.min(r.maxX - r.minX, r.maxY - r.minY) * s > pismo * 1.6 &&
        Math.max(r.maxX - r.minX, r.maxY - r.minY) * s > pismo * 8
      ) {
        const obrot = r.maxY - r.minY > r.maxX - r.minX ? ` transform="rotate(-90 ${f(X(p))} ${f(Y(p))})"` : '';
        c.push(tekst({ x: X(p), y: Y(p) }, 'plac manewrowy', pismo * 0.85, `fill="${BARWY.tusz}"${obrot}`));
      }
    }
    for (const g of t.parkingi) {
      c.push(`<path d="${sciezka([g.manewrowa])}" fill="${BARWY.jezdnia}"/>`);
      c.push(`<path d="${sciezka(g.stanowiska)}" fill="#fff" stroke="${BARWY.szary}" stroke-width=".7"/>`);
    }
    if (t.rekreacja)
      c.push(`<path d="${sciezka([t.rekreacja])}" fill="#eadfc4" stroke="${BARWY.tusz}" stroke-width=".7"/>`);
    if (t.placZabaw) {
      c.push(`<path d="${sciezka([t.placZabaw])}" fill="${BARWY.plac}" stroke="${BARWY.tusz}" stroke-width=".9"/>`);
      const q = punktWewnetrzny([t.placZabaw]);
      const r = ramka(t.placZabaw);
      const miesciSie = (r.maxX - r.minX) * s > pismo * 5.2;
      c.push(
        `<g paint-order="stroke" stroke="#fff" stroke-width="${miesciSie ? 0 : 3}">${tekst(
          { x: X(q), y: miesciSie ? Y(q) : Y({ x: 0, y: r.minY }) + pismo * 0.8 },
          'plac zabaw',
          pismo * 0.8,
          `fill="${BARWY.tusz}"`,
        )}</g>`,
      );
    }
    if (t.odpady) c.push(`<path d="${sciezka([t.odpady])}" fill="#5b646c" stroke="${BARWY.tusz}" stroke-width=".7"/>`);
    if (t.garaz) {
      if (t.garaz.wjazd)
        c.push(`<path d="${sciezka([t.garaz.wjazd])}" fill="url(#rampa)" stroke="${BARWY.tusz}" stroke-width=".8"/>`);
      c.push(
        `<path d="${sciezka(t.garaz.obrys)}" fill="none" stroke="${BARWY.tusz}" stroke-width="1" stroke-dasharray="7 4"/>`,
      );
    }
  }
  if (o.obszarZabudowy)
    c.push(
      `<path d="${sciezka(o.obszarZabudowy)}" fill="none" stroke="${BARWY.czerwien}" stroke-width="1.1" stroke-dasharray="4 3"/>`,
    );
  for (const l of (o.linie ?? []).flatMap((x) => przytnijLinie(x, kadr)))
    c.push(`<path d="${linia(l)}" fill="none" stroke="${BARWY.czerwien}" stroke-width="1.8"/>`);
  for (const q of (o.istniejace ?? []).filter((x) => x.zostaje || !w)) {
    const r = ramka(q.rzut.flat());
    const p = punktWewnetrzny(q.rzut);
    c.push(
      `<path d="${sciezka(q.rzut)}" fill="#efe3c9" stroke="${BARWY.tusz}" stroke-width="1.6"/>`,
      tekst(
        { x: X(p), y: Y(p) },
        q.kondygnacje ? rzymska(q.kondygnacje) : 'istn.',
        pismo * 1.1,
        `font-weight="600" fill="${BARWY.tusz}"`,
      ),
    );
    if ((r.maxX - r.minX) * s > pismo * 6 && q.kondygnacje)
      c.push(tekst({ x: X(p), y: Y(p) + pismo * 1.15 }, 'stoi', pismo * 0.8, `fill="${BARWY.tusz}"`));
  }
  for (const q of w?.bryly ?? []) {
    c.push(
      `<path d="${sciezka([q.rzut])}" fill="${q.zielonyDach ? BARWY.zielen : '#fff'}"/><path d="${sciezka([q.rzut])}" fill="url(#szraf)" stroke="${BARWY.tusz}" stroke-width="2.1" stroke-linejoin="miter"/>`,
    );
    if (q.dach) {
      const [k1, k2] = q.dach.kalenica;
      c.push(`<path d="${linia([k1, k2])}" fill="none" stroke="${BARWY.tusz}" stroke-width="1.3"/>`);
    }
    if (q.cofnieta) c.push(`<path d="${sciezka([q.cofnieta])}" fill="none" stroke="${BARWY.tusz}" stroke-width=".9"/>`);
    const p = punktWewnetrzny([q.rzut]);
    const R = Math.max(pismo * 1.05, Math.min(pismo * 1.7, 4.4 * s));
    // Poddasze zapisuje się na mapach po plusie: „I+p”.
    const opis = q.dach?.poddasze ? `${rzymska(q.kondygnacje - 1)}+p` : rzymska(q.kondygnacje);
    c.push(
      `<rect x="${f(X(p) - R * (0.55 + opis.length * 0.26))}" y="${f(Y(p) - R * 0.68)}" width="${f(R * (1.1 + opis.length * 0.52))}" height="${f(R * 1.36)}" fill="#fff"/>`,
      tekst({ x: X(p), y: Y(p) }, opis, R, `font-weight="600" fill="${BARWY.tusz}"`),
    );
  }

  // Budynki do rozbiórki kreskujemy na wierzchu, żeby było widać, co znika pod nowym budynkiem.
  for (const q of (o.istniejace ?? []).filter((x) => !x.zostaje && w))
    c.push(`<path d="${sciezka(q.rzut)}" fill="none" stroke="#8a5a2b" stroke-width="1.4" stroke-dasharray="6 3"/>`);

  // Granica działki: linia kreska-kropka, litery boków i długości
  if (o.cala)
    c.push(
      `<path d="${sciezka(o.cala)}" fill="none" stroke="${BARWY.tusz}" stroke-width="1.2" stroke-dasharray="15 4 3 4"/>`,
    );
  c.push(
    `<path d="${sciezka(d.obrys)}" fill="none" stroke="${BARWY.tusz}" stroke-width="2.4" stroke-dasharray="15 4 3 4"/>`,
  );
  for (const k of d.boki) {
    if (o.podpisy === false || k.dlugosc * s < 26) continue;
    const a = k.punkty[0] as Punkt;
    const e = k.punkty[k.punkty.length - 1] as Punkt;
    const L = odleglosc(a, e) || 1;
    const srodek = srodekLamanej(k.punkty);
    const n = { x: (e.y - a.y) / L, y: -(e.x - a.x) / L };
    const q = { x: X(srodek) + n.x * pismo * 1.5, y: Y(srodek) - n.y * pismo * 1.5 };
    c.push(
      `<g paint-order="stroke" stroke="#fff" stroke-width="3" stroke-linejoin="round">${tekst(q, `${k.id} · ${pl(k.dlugosc)} m`, pismo * 0.88, `fill="${BARWY.tusz}" font-weight="500"`)}</g>`,
    );
  }
  if (w)
    for (const y of wymiary(d, w)) {
      const p = { x: X(y.a), y: Y(y.a) };
      const q = { x: X(y.b), y: Y(y.b) };
      const sr = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      c.push(
        `<path d="M${f(p.x)} ${f(p.y)}L${f(q.x)} ${f(q.y)}" stroke="${BARWY.czerwien}" stroke-width="1" marker-start="url(#kreska)" marker-end="url(#kreska)"/>`,
        `<g paint-order="stroke" stroke="#fff" stroke-width="3">${tekst(sr, pl(y.m), pismo * 0.82, `fill="${BARWY.czerwien}" font-weight="600"`)}</g>`,
      );
    }

  // Podpis pod rysunkiem ma własne białe tło, żeby nie mieszał się z budynkami sąsiadów.
  if (stopka) c.push(`<rect x="0" y="${H}" width="${W}" height="${stopka}" fill="${BARWY.tlo}"/>`);

  // Północ i podziałka
  const nx = W - 26;
  c.push(
    `<g transform="translate(${nx} 34)"><path d="M0 -20L6 10L0 5L-6 10Z" fill="${BARWY.tusz}"/>${tekst({ x: 0, y: 20 }, 'N', 11, `font-weight="600" fill="${BARWY.tusz}"`)}</g>`,
  );
  const krok = [5, 10, 20, 50, 100, 200].find((k) => k * s > 70) ?? 500;
  const py = H + stopka - 16;
  c.push(
    `<g transform="translate(16 ${py})"><path d="M0 -4V4M0 0H${f(krok * s)}M${f(krok * s)} -4V4M${f((krok * s) / 2)} -3V3" stroke="${BARWY.tusz}" stroke-width="1.2" fill="none"/><text x="${f(krok * s + 8)}" y="0" font-size="11" dominant-baseline="central" fill="${BARWY.tusz}">${krok} m</text></g>`,
  );
  if (stopka && w) {
    const poz: [string, string][] = [
      [
        `<rect width="14" height="10" fill="url(#szraf)" stroke="${BARWY.tusz}" stroke-width="1.4"/>`,
        'budynek (kondygnacje)',
      ],
      [`<path d="M0 5H16" stroke="${BARWY.czerwien}" stroke-width="1.2" stroke-dasharray="4 3"/>`, 'granica zabudowy'],
      ...(o.linie?.some((l) => wKadrze(l))
        ? [
            [`<path d="M0 5H16" stroke="${BARWY.czerwien}" stroke-width="1.8"/>`, 'linia zabudowy z planu'] as [
              string,
              string,
            ],
          ]
        : []),
      ...(o.istniejace?.some((q) => !q.zostaje)
        ? [
            [`<path d="M0 5H16" stroke="#8a5a2b" stroke-width="1.3" stroke-dasharray="6 3"/>`, 'do rozbiórki'] as [
              string,
              string,
            ],
          ]
        : []),
      ...(o.istniejace?.some((q) => q.zostaje)
        ? [
            [`<rect width="14" height="10" fill="#efe3c9" stroke="${BARWY.tusz}" stroke-width="1.2"/>`, 'już stoi'] as [
              string,
              string,
            ],
          ]
        : []),
      ...(w.teren.garaz
        ? [
            [
              `<path d="M0 5H16" stroke="${BARWY.tusz}" stroke-width="1.1" stroke-dasharray="6 3"/>`,
              'garaż podziemny',
            ] as [string, string],
          ]
        : []),
      [`<rect width="14" height="10" fill="${BARWY.zielen}" stroke="#b9cfa8" stroke-width=".8"/>`, 'zieleń'],
      ...(w.teren.odpady ? [['<rect width="14" height="10" fill="#5b646c"/>', 'odpady'] as [string, string]] : []),
    ];
    let lx = Math.max(160, krok * s + 80);
    for (const [ikona, opis] of poz) {
      const dl = 24 + opis.length * 5.6;
      if (lx + dl > W - 6) break;
      c.push(
        `<g transform="translate(${f(lx)} ${py - 5})">${ikona}<text x="21" y="5" font-size="11" dominant-baseline="central" fill="${BARWY.tusz}">${esc(opis)}</text></g>`,
      );
      lx += dl + 14;
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H + stopka}" width="${W}" height="${H + stopka}" font-family="Barlow, 'DIN Alternate', 'Segoe UI', sans-serif" role="img" aria-label="${esc(o.tytul ?? 'Koncepcja zagospodarowania działki')}"><defs><pattern id="szraf" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><path d="M0 0V6" stroke="${BARWY.tusz}" stroke-width=".9" stroke-opacity=".5"/></pattern><pattern id="rampa" width="5" height="5" patternUnits="userSpaceOnUse"><rect width="5" height="5" fill="${BARWY.jezdnia}"/><path d="M0 2.5H5" stroke="#8a939b" stroke-width=".7"/></pattern><marker id="kreska" viewBox="-5 -5 10 10" markerWidth="9" markerHeight="9" orient="auto"><path d="M-3 3L3 -3" stroke="${BARWY.czerwien}" stroke-width="1.4"/></marker><clipPath id="kadr"><rect width="${W}" height="${H + stopka}"/></clipPath></defs><rect width="${W}" height="${H + stopka}" fill="${BARWY.tlo}"/><g clip-path="url(#kadr)">${c.join('')}</g></svg>`;
}

const doBrzegu = (p: Punkt, r: Pierscien): number =>
  Math.min(...r.map((a, i) => odlegloscOdOdcinka(p, a, r[(i + 1) % r.length] as Punkt)));

function srodekLamanej(l: Punkt[]): Punkt {
  let dl = 0;
  for (let i = 1; i < l.length; i++) dl += odleglosc(l[i - 1] as Punkt, l[i] as Punkt);
  let z = dl / 2;
  for (let i = 1; i < l.length; i++) {
    const a = l[i - 1] as Punkt;
    const b = l[i] as Punkt;
    const L = odleglosc(a, b);
    if (z <= L) return { x: a.x + ((b.x - a.x) * z) / (L || 1), y: a.y + ((b.y - a.y) * z) / (L || 1) };
    z -= L;
  }
  return l[l.length - 1] as Punkt;
}

function najdluzszyWidoczny(l: Punkt[], k: { x0: number; y1: number; szer: number; wys: number }) {
  const w = (p: Punkt) => p.x > k.x0 + 4 && p.x < k.x0 + k.szer - 4 && p.y < k.y1 - 4 && p.y > k.y1 - k.wys + 4;
  let naj: { a: Punkt; b: Punkt; L: number } | null = null;
  for (let i = 1; i < l.length; i++) {
    const p = l[i - 1] as Punkt;
    const q = l[i] as Punkt;
    // Dzielimy długie odcinki, żeby podpis trafił w widoczną część drogi.
    const n = Math.max(1, Math.ceil(odleglosc(p, q) / 5));
    let start: Punkt | null = null;
    for (let j = 0; j <= n; j++) {
      const r = { x: p.x + ((q.x - p.x) * j) / n, y: p.y + ((q.y - p.y) * j) / n };
      if (w(r)) {
        start ??= r;
        const L = odleglosc(start, r);
        if (!naj || L > naj.L) naj = { a: start, b: r, L };
      } else start = null;
    }
  }
  return naj && naj.L > 18 ? naj : null;
}

/** Najkrótsze odległości budynków od boków działki: po jednym wymiarze na bok, najwyżej cztery. */
function wymiary(d: Dzialka, w: Wariant): { a: Punkt; b: Punkt; m: number }[] {
  const wynik: { a: Punkt; b: Punkt; m: number }[] = [];
  for (const k of [...d.boki].sort((p, q) => q.dlugosc - p.dlugosc)) {
    let naj: { a: Punkt; b: Punkt; m: number } | null = null;
    for (const b of w.bryly)
      for (const p of gestePunkty(b.rzut))
        for (let i = 1; i < k.punkty.length; i++) {
          const a = k.punkty[i - 1] as Punkt;
          const e = k.punkty[i] as Punkt;
          const m = odlegloscOdOdcinka(p, a, e);
          if (naj && m > naj.m - 0.01) continue;
          const L2 = (e.x - a.x) ** 2 + (e.y - a.y) ** 2;
          const t = Math.max(0, Math.min(1, ((p.x - a.x) * (e.x - a.x) + (p.y - a.y) * (e.y - a.y)) / L2));
          naj = { a: p, b: { x: a.x + t * (e.x - a.x), y: a.y + t * (e.y - a.y) }, m };
        }
    if (naj && naj.m > 1 && naj.m < 40) wynik.push(naj);
    if (wynik.length === 4) break;
  }
  return wynik;
}

/** Środki ścian przed narożnikami: wymiar w połowie ściany czyta się lepiej niż przy rogu. */
function gestePunkty(r: Pierscien): Punkt[] {
  const srodki = r.map((p, i) => {
    const q = r[(i + 1) % r.length] as Punkt;
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  });
  return [...srodki, ...r];
}
