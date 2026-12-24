import {
  type Obszar,
  type Pierscien,
  type Punkt,
  prostokat,
  przytnijLinie,
  ramka,
  suma,
  wewnatrz,
} from '../geo/geometria.js';
import type { Linia, Scena, ScenaWariantu, XY } from './scena.js';

/**
 * Aksonometria koncepcji jako rysunek wektorowy: na okładkę raportu, do rozmowy bez widoku 3D i na stronę.
 * Rzut równoległy, więc wysokości i odległości zachowują proporcje jak na planszy architektonicznej.
 */
export interface OpcjeAksonometrii {
  szerokosc?: number;
  /** Skąd patrzymy: 0 = z południa, dodatnie = bardziej ze wschodu [°]. */
  azymut?: number;
  /** Kąt patrzenia w dół [°]. */
  pochylenie?: number;
  /** Godziny względem południa słonecznego; od nich zależy cień w dniu równonocy. */
  godzina?: number;
  /** Ile metrów otoczenia pokazać wokół działki. */
  margines?: number;
}

export const BARWY_BRYL = {
  trawa: '#dcebd0',
  jezdnia: '#cfd4d9',
  chodnik: '#eef0f2',
  droga: '#e4e7ea',
  tusz: '#15191c',
  linia: '#3a434a',
  szklo: '#6d8291',
  sasiad: '#eef1f3',
  sasiadLinia: '#aab3ba',
  plac: '#f3cf8e',
  drzewo: '#8db574',
  drzewoCien: '#6f9a57',
  auta: ['#ffffff', '#9aa5ae', '#39434b', '#b23a3a', '#4d6f8f'],
} as const;

const f = (v: number) => (Math.round(v * 10) / 10).toString();
const naPunkty = (l: Linia): Pierscien => l.map(([x, y]) => ({ x, y }));
const poleXY = (r: Linia) =>
  r.reduce((s, [x, y], i) => {
    const [a, b] = r[(i + 1) % r.length] as XY;
    return s + x * b - a * y;
  }, 0) / 2;

interface Obiekt {
  rzut: Linia;
  rysuj: () => string;
}

/** Losowość powtarzalna: ten sam wariant wygląda zawsze tak samo. */
function kostka(ziarno: number) {
  let s = ziarno;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

export function aksonometria(s: Scena, numer = 0, o: OpcjeAksonometrii = {}): string {
  const w = s.warianty[numer];
  const W = o.szerokosc ?? 1000;
  const A = ((o.azymut ?? domyslnyAzymut(s)) * Math.PI) / 180;
  const fi = ((o.pochylenie ?? 38) * Math.PI) / 180;
  const [cA, sA, sF, cF] = [Math.cos(A), Math.sin(A), Math.sin(fi), Math.cos(fi)];
  const u = ([x, y]: XY) => x * cA + y * sA;
  const v = ([x, y]: XY) => -x * sA + y * cA;

  // Kadr: działka z otoczeniem i dachy, żeby nic nie wyszło poza rysunek.
  const m = o.margines ?? 14;
  const obrys = s.obrys.flat();
  const h = Math.max(4, ...(w?.bryly ?? []).map((b) => b.h));
  const [u0, u1] = [Math.min(...obrys.map(u)) - m, Math.max(...obrys.map(u)) + m];
  const [v0, v1] = [Math.min(...obrys.map(v)) - m, Math.max(...obrys.map(v)) + m];
  const skala = W / (u1 - u0);
  const gora = v1 * sF + h * cF * 0.9;
  const H = Math.round((gora - v0 * sF) * skala);
  const P = (p: XY, z = 0): [number, number] => [(u(p) - u0) * skala, (gora - v(p) * sF - z * cF) * skala];
  const d = (l: Linia, z = 0) => `M${l.map((p) => P(p, z).map(f).join(' ')).join('L')}Z`;
  const ks = (l: Linia[], z = 0) => l.map((r) => d(r, z)).join('');
  const poly = (l: Linia[], fill: string, extra = '') =>
    l.length ? `<path d="${ks(l)}" fill="${fill}" ${extra}/>` : '';
  const gr = (mm: number) => f(Math.max(0.5, (mm * W) / 1000));

  // Słońce w dniu równonocy, jak w obliczeniach nasłonecznienia.
  const lat = (s.szerokosc * Math.PI) / 180;
  const Hs = ((o.godzina ?? 2.2) * 15 * Math.PI) / 180;
  const [e, n, g] = [-Math.sin(Hs), -Math.sin(lat) * Math.cos(Hs), Math.cos(lat) * Math.cos(Hs)];
  const poz = Math.hypot(e, n);
  const slonce = { x: e / poz, y: n / poz };
  const cienNaMetr: XY = [-e / Math.max(0.05, g), -n / Math.max(0.05, g)];

  const cien = (r: Linia, z: number): Obszar => {
    const p = naPunkty(r);
    const q = p.map((t) => ({ x: t.x + cienNaMetr[0] * z, y: t.y + cienNaMetr[1] * z }));
    const boki = p.map((a, i): Pierscien => {
      const j = (i + 1) % p.length;
      const c = [a, p[j] as Punkt, q[j] as Punkt, q[i] as Punkt];
      return poleXY(c.map((t): XY => [t.x, t.y])) < 0 ? c.reverse() : c;
    });
    return [p, q, ...boki];
  };
  /** Cień połaci: otoczka cieni narożników okapu i końców kalenicy. */
  const cienDachu = (f: [number, number, number][][]): Obszar => [
    otoczka(f.flat().map(([x, y, z]) => ({ x: x + cienNaMetr[0] * z, y: y + cienNaMetr[1] * z }))),
  ];
  const naLinie = (x: Obszar): Linia[] => x.map((r) => r.map((t): XY => [t.x, t.y]));

  const c: string[] = [];
  // Tylko drogi przy działce: rasteryzator wywraca się na kształtach daleko poza rysunkiem.
  const r = ramka(naPunkty(obrys));
  const blisko = { minX: r.minX - 80, maxX: r.maxX + 80, minY: r.minY - 80, maxY: r.maxY + 80 };
  for (const l of s.drogi.flatMap((t) => przytnijLinie(naPunkty(t.l), blisko))) {
    const pas = wstega(
      l.map((t): XY => [t.x, t.y]),
      6,
    );
    c.push(poly(naLinie(suma(pas.map(naPunkty))), BARWY_BRYL.droga));
  }
  c.push(poly(s.obrys, BARWY_BRYL.trawa, 'fill-rule="evenodd"'));
  if (w) {
    c.push(poly(w.chodniki, BARWY_BRYL.chodnik), poly(w.jezdnie, BARWY_BRYL.jezdnia));
    if (w.rampa) c.push(poly([w.rampa], '#b3bac0'));
    c.push(poly(w.stanowiska, '#f7f8f9', `stroke="${BARWY_BRYL.sasiadLinia}" stroke-width="${gr(0.7)}"`));
    if (w.plac) c.push(poly([w.plac], BARWY_BRYL.plac));
    if (w.rekreacja) c.push(poly([w.rekreacja], '#eadfc4'));
  }
  // Cień wszystkich brył naraz, żeby nakładające się plamy nie ciemniały podwójnie.
  const rzucajace = [
    ...(w?.bryly ?? []).flatMap((b) =>
      b.d
        ? cien(b.r, b.d.o).concat(cienDachu(b.d.f))
        : cien(b.g ? b.g : b.r, b.h).concat(b.g ? cien(b.r, b.c + (b.n - 1) * b.k) : []),
    ),
    ...s.sasiedzi.filter((b) => b.r.some((p) => u(p) > u0 && u(p) < u1)).flatMap((b) => cien(b.r, b.h)),
  ];
  if (rzucajace.length) c.push(poly(naLinie(suma(rzucajace)), BARWY_BRYL.tusz, 'fill-opacity=".13"'));
  c.push(
    `<path d="${ks(s.obrys)}" fill="none" stroke="${BARWY_BRYL.tusz}" stroke-width="${gr(2)}" stroke-dasharray="${gr(13)} ${gr(4)} ${gr(3)} ${gr(4)}"/>`,
  );
  for (const b of s.stoi ?? [])
    c.push(
      `<path d="${d(b.r)}" fill="none" stroke="#8a5a2b" stroke-width="${gr(1.2)}" stroke-dasharray="${gr(6)} ${gr(3)}"/>`,
    );
  if (w?.garaz)
    c.push(
      `<path d="${ks(w.garaz)}" fill="none" stroke="${BARWY_BRYL.linia}" stroke-width="${gr(1)}" stroke-dasharray="${gr(6)} ${gr(4)}"/>`,
    );

  const los = kostka(20261223);
  const obiekty: Obiekt[] = [];
  /** Ściany widoczne z tej strony; ton zależy od kąta padania słońca. */
  const sciany = (r: Linia, z0: number, z1: number, jasna: string, linia: string, detal?: Detal): string =>
    r
      .map((p, i) => ({ p, q: r[(i + 1) % r.length] as XY, i }))
      .filter(({ p, q }) => v([q[1] - p[1], -(q[0] - p[0])]) < -1e-6)
      .sort((a, b) => v(b.p) + v(b.q) - v(a.p) - v(a.q))
      .map(({ p, q, i }) => {
        const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
        const nn = { x: (q[1] - p[1]) / L, y: -(q[0] - p[0]) / L };
        const swiatlo = Math.max(0, nn.x * slonce.x + nn.y * slonce.y);
        const sciana = `M${[P(p, z0), P(q, z0), P(q, z1), P(p, z1)].map((t) => t.map(f).join(' ')).join('L')}Z`;
        return `<path d="${sciana}" fill="${sciemnij(jasna, 0.13 * (1 - swiatlo))}" stroke="${linia}" stroke-width="${gr(1)}" stroke-linejoin="round"/>${detal ? detal(p, q, L, nn, i) : ''}`;
      })
      .join('');
  type Detal = (p: XY, q: XY, L: number, nn: Punkt, sciana: number) => string;

  /** Czy narysowany sąsiad nachodzi na działkę: jego górna krawędź wchodzi w jej obrys na rysunku. */
  const naRysunku = s.obrys.map((r) => r.map((p) => P(p)).map(([x, y]) => ({ x, y })));
  const zaslania = (r: Linia, wys: number) =>
    r.some((p) => {
      const [x, y] = P(p, wys);
      return wewnatrz({ x, y }, naRysunku);
    }) && !r.some((p) => wewnatrz({ x: p[0], y: p[1] }, s.obrys.map(naPunkty)));
  for (const b of s.sasiedzi) {
    if (!b.r.some((p) => u(p) > u0 - 5 && u(p) < u1 + 5 && v(p) > v0 - 5 && v(p) < v1 + 25)) continue;
    const r = poleXY(b.r) < 0 ? [...b.r].reverse() : b.r;
    const jasna = b.w ? '#efe3c9' : BARWY_BRYL.sasiad;
    const kontur = b.w ? BARWY_BRYL.tusz : BARWY_BRYL.sasiadLinia;
    // Sąsiad stojący między patrzącym a działką zasłaniałby koncepcję, więc zostaje z niego sam obrys.
    const przed = obrys.some((p) => Math.abs(u(p) - u(r[0] as XY)) < 40 && v(p) > v(r[0] as XY)) && zaslania(r, b.h);
    obiekty.push({
      rzut: r,
      rysuj: () =>
        przed
          ? `<path d="${d(r)}" fill="${BARWY_BRYL.sasiad}" fill-opacity=".7" stroke="${BARWY_BRYL.sasiadLinia}" stroke-width="${gr(1)}"/>`
          : sciany(r, 0, b.h, jasna, kontur) +
            `<path d="${d(r, b.h)}" fill="${b.w ? '#f6eeda' : '#f8fafb'}" stroke="${kontur}" stroke-width="${gr(1)}"/>`,
    });
  }
  const styl = STYLE[w?.rodzaj ?? 'wielorodzinna'] ?? (STYLE.wielorodzinna as Styl);
  for (const b of w?.bryly ?? []) {
    const dach = b.d ? b.d.o : b.g ? b.c + (b.n - 1) * b.k : b.h;
    /** Na poddaszu okna są w szczytach i połaciach, a nie w niskiej ściance pod okapem. */
    const pietra = b.d?.p ? b.n - 1 : b.g ? b.n - 1 : b.n;
    const okna =
      (od: number, doo: number, balkony: boolean, slepe: number[] = []): Detal =>
      (p, q, L, nn, sciana) => {
        if (slepe.includes(sciana)) return '';

        if (L < 4 || !styl.szer) return bramy(b, p, q, L);
        const osi = Math.max(1, Math.floor((L - 1) / styl.os));
        const okno: string[] = [];
        const plyty: string[] = [];
        const na = (t: number, wys: number, dalej = 0): string =>
          P([p[0] + (q[0] - p[0]) * t + nn.x * dalej, p[1] + (q[1] - p[1]) * t + nn.y * dalej], wys)
            .map(f)
            .join(' ');
        for (let k = od; k < doo; k++)
          for (let i = 0; i < osi; i++) {
            const t = (i + 0.5) / osi;
            const poziom = b.c + k * b.k;
            const balkon = balkony && styl.balkony && k > 0 && nn.y < 0.35 && i % 2 === 0 && L > 9;
            const pol = (balkon ? 1.1 : styl.szer / 2) / L;
            const [z0, z1] = balkon ? [poziom + 0.1, poziom + 2.3] : [poziom + styl.od, poziom + styl.od + styl.wys];
            okno.push(`M${na(t - pol, z0)}L${na(t + pol, z0)}L${na(t + pol, z1)}L${na(t - pol, z1)}Z`);
            if (balkon) {
              const b2 = 1.5 / L;
              plyty.push(
                `M${na(t - b2, poziom, 0)}L${na(t - b2, poziom, 1.4)}L${na(t + b2, poziom, 1.4)}L${na(t + b2, poziom, 0)}Z`,
                `M${na(t - b2, poziom - 0.1, 1.4)}L${na(t + b2, poziom - 0.1, 1.4)}L${na(t + b2, poziom + 1, 1.4)}L${na(t - b2, poziom + 1, 1.4)}Z`,
              );
            }
          }
        return `<path d="${okno.join('')}" fill="${BARWY_BRYL.szklo}"/>${plyty.length ? `<path d="${plyty.join('')}" fill="#fff" stroke="${BARWY_BRYL.linia}" stroke-width="${gr(0.6)}"/>` : ''}`;
      };
    obiekty.push({
      rzut: b.r,
      rysuj: () => {
        const t: string[] = [sciany(b.r, 0, dach, '#ffffff', BARWY_BRYL.tusz, okna(0, pietra, true, b.s))];
        if (b.d) {
          t.push(dachStromy(b.d));
          if (w?.rodzaj === 'szeregowa' || w?.rodzaj === 'blizniacza')
            t.push(podzialy(b.r, dach, w.rodzaj === 'szeregowa' ? 6.5 : 0, b.h));
          return t.join('');
        }
        const pokrycie = b.z ? '#cfe3bf' : '#f4f6f7';
        t.push(
          `<path d="${d(b.r, dach)}" fill="${b.g ? '#eceff1' : pokrycie}" stroke="${BARWY_BRYL.tusz}" stroke-width="${gr(1.2)}"/>`,
        );
        if (b.g)
          t.push(
            sciany(b.g, dach, b.h, '#ffffff', BARWY_BRYL.tusz, okna(b.n - 1, b.n, false)),
            `<path d="${d(b.g, b.h)}" fill="${pokrycie}" stroke="${BARWY_BRYL.tusz}" stroke-width="${gr(1.2)}"/>`,
          );
        if (w?.rodzaj === 'wielorodzinna' || w?.rodzaj === 'biurowa') t.push(nadbudowka(b));
        if (w?.rodzaj === 'szeregowa' || w?.rodzaj === 'blizniacza')
          t.push(podzialy(b.r, b.h, w.rodzaj === 'szeregowa' ? 6.5 : 0));
        return t.join('');
      },
    });
  }
  /** Okna dachowe w dolnej połowie połaci, co drugą oś elewacji. */
  const oknaPolaciowe = (q: [number, number, number][]): string => {
    const [a, b, , d1] = q as [
      [number, number, number],
      [number, number, number],
      [number, number, number],
      [number, number, number],
    ];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const S = Math.hypot(d1[0] - a[0], d1[1] - a[1], d1[2] - a[2]);
    const ile = Math.max(1, Math.round(L / 5));
    const na = (t: number, u: number) => {
      const w = [0, 1, 2].map((i) => {
        const [p0, p1, p2] = [a[i], b[i], d1[i]] as [number, number, number];
        return p0 + (p1 - p0) * t + (p2 - p0) * u;
      }) as [number, number, number];
      return P([w[0], w[1]], w[2]).map(f).join(' ');
    };
    const [szer, od, doo] = [0.5 / L, 1.3 / S, 2.6 / S];
    if (doo > 0.8) return '';
    const okna = Array.from({ length: ile }, (_, i) => {
      const t = (i + 0.5) / ile;
      return `M${na(t - szer, od)}L${na(t + szer, od)}L${na(t + szer, doo)}L${na(t - szer, doo)}Z`;
    });
    return `<path d="${okna.join('')}" fill="${BARWY_BRYL.szklo}" stroke="#fff" stroke-width="${gr(0.6)}"/>`;
  };
  /** Połacie i szczyty od najdalszych; tylko te, które widać z tej strony. */
  const dachStromy = ({ f: sciany3d, p: poddasze }: NonNullable<ScenaWariantu['bryly'][number]['d']>): string =>
    sciany3d
      .map((q, i) => {
        const [a, b1, c1] = q as [[number, number, number], [number, number, number], [number, number, number]];
        const [ax, ay, az] = [b1[0] - a[0], b1[1] - a[1], b1[2] - a[2]];
        const [bx, by, bz] = [c1[0] - a[0], c1[1] - a[1], c1[2] - a[2]];
        const n = { x: ay * bz - az * by, y: az * bx - ax * bz, z: ax * by - ay * bx };
        const L = Math.hypot(n.x, n.y, n.z) || 1;
        const widac = (-v([n.x, n.y]) * cF + n.z * sF) / L;
        const dalej = q.reduce((s, x) => s + v([x[0], x[1]]), 0) / q.length;
        const jasno = Math.max(0, (n.x * slonce.x * 0.8 + n.y * slonce.y * 0.8 + n.z * 0.6) / L);
        return { q, i, widac, dalej, jasno };
      })
      .filter((x) => x.widac > 0.01)
      .sort((x, y) => y.dalej - x.dalej)
      .map(({ q, i, jasno }) => {
        const szczyt = i > 1;
        const sciezka = `M${q.map(([x, y, z]) => P([x, y], z).map(f).join(' ')).join('L')}Z`;
        const kolor = szczyt ? sciemnij('#ffffff', 0.13 * (1 - jasno)) : sciemnij('#c9ced3', 0.22 * (1 - jasno));
        const obraz = `<path d="${sciezka}" fill="${kolor}" stroke="${BARWY_BRYL.tusz}" stroke-width="${gr(1.2)}" stroke-linejoin="round"/>`;
        if (!poddasze) return obraz;
        if (!szczyt) return obraz + oknaPolaciowe(q as [number, number, number][]);
        // Okno poddasza na środku szczytu, w dolnej połowie trójkąta.
        const [a, e, k] = q as [[number, number, number], [number, number, number], [number, number, number]];
        const L = Math.hypot(e[0] - a[0], e[1] - a[1]);
        const [z0, z1] = [a[2] + 0.1 * (k[2] - a[2]), a[2] + 0.42 * (k[2] - a[2])];
        const na = (t: number, z: number) =>
          P([a[0] + (e[0] - a[0]) * t, a[1] + (e[1] - a[1]) * t], z)
            .map(f)
            .join(' ');
        const u = Math.min(0.16, 0.8 / L);
        return `${obraz}<path d="M${na(0.5 - u, z0)}L${na(0.5 + u, z0)}L${na(0.5 + u, z1)}L${na(0.5 - u, z1)}Z" fill="${BARWY_BRYL.szklo}"/>`;
      })
      .join('');
  /** Granice między segmentami szeregu albo połówkami bliźniaka: kreska przez dach i widoczną ścianę. */
  const podzialy = (r: Linia, wys: number, modul: number, kalenica = wys): string => {
    const [a, z] = najdluzsza(r);
    const L = Math.hypot(z[0] - a[0], z[1] - a[1]);
    const ile = modul ? Math.round(L / modul) : 2;
    const [nx, ny] = [-(z[1] - a[1]) / L, (z[0] - a[0]) / L];
    const szer = Math.max(...r.map((p) => (p[0] - a[0]) * nx + (p[1] - a[1]) * ny));
    return Array.from({ length: ile - 1 }, (_, i) => {
      const t = (i + 1) / ile;
      const p: XY = [a[0] + (z[0] - a[0]) * t, a[1] + (z[1] - a[1]) * t];
      const q: XY = [p[0] + nx * szer, p[1] + ny * szer];
      const bliska = v(p) < v(q) ? p : q;
      const naDachu =
        kalenica > wys
          ? `${P(bliska, wys).map(f).join(' ')}L${P([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], kalenica)
              .map(f)
              .join(' ')}`
          : `${P(p, wys).map(f).join(' ')}L${P(q, wys).map(f).join(' ')}`;
      return `<path d="M${naDachu}M${P(bliska, wys).map(f).join(' ')}L${P(bliska).map(f).join(' ')}" fill="none" stroke="${BARWY_BRYL.linia}" stroke-width="${gr(0.8)}"/>`;
    }).join('');
  };
  /** Wyjście z szybu windy na środku dachu. */
  const nadbudowka = (b: { r: Linia; g?: Linia; h: number }): string => {
    const r = b.g ?? b.r;
    const sr: XY = [r.reduce((q, p) => q + p[0], 0) / r.length, r.reduce((q, p) => q + p[1], 0) / r.length];
    if (!wewnatrz({ x: sr[0], y: sr[1] }, [naPunkty(r)])) return '';
    const [a, z] = najdluzsza(r);
    const kat = Math.atan2(z[1] - a[1], z[0] - a[0]);
    const k = naLinie([prostokat(-2, -1.3, 2, 1.3)])[0] as Linia;
    const q = k.map(
      ([x, y]): XY => [sr[0] + x * Math.cos(kat) - y * Math.sin(kat), sr[1] + x * Math.sin(kat) + y * Math.cos(kat)],
    );
    return (
      sciany(q, b.h, b.h + 1.5, '#ffffff', BARWY_BRYL.linia) +
      `<path d="${d(q, b.h + 1.5)}" fill="#fff" stroke="${BARWY_BRYL.linia}" stroke-width="${gr(0.8)}"/>`
    );
  };
  const bramy = (b: { r: Linia; p?: Linia }, p: XY, q: XY, L: number): string => {
    if (!b.p || L < 15) return '';
    const przy = [p, q].every((t) => (b.p as Linia).some((x) => Math.hypot(x[0] - t[0], x[1] - t[1]) < 0.5));
    if (!przy) return '';
    const na = (t: number, z: number) =>
      P([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t], z)
        .map(f)
        .join(' ');
    return `<path d="${Array.from({ length: Math.floor((L - 4) / 5) }, (_, k) => {
      const [t0, t1] = [(3 + k * 5) / L, (6 + k * 5) / L];
      return `M${na(t0, 1.1)}L${na(t1, 1.1)}L${na(t1, 4.1)}L${na(t0, 4.1)}Z`;
    }).join('')}" fill="${BARWY_BRYL.szklo}"/>`;
  };
  if (w?.odpady) {
    const r = w.odpady;
    obiekty.push({
      rzut: r,
      rysuj: () =>
        sciany(r, 0, 2.2, '#c3cad0', BARWY_BRYL.linia) +
        `<path d="${d(r, 2.2)}" fill="#d6dce1" stroke="${BARWY_BRYL.linia}" stroke-width="${gr(0.8)}"/>`,
    });
  }
  for (const p of w?.stanowiska ?? []) {
    if (los() < 0.35) continue;
    const kolor = BARWY_BRYL.auta[Math.floor(los() * BARWY_BRYL.auta.length)] as string;
    const auto = zmniejsz(p, 0.82, 0.7);
    obiekty.push({
      rzut: auto,
      rysuj: () =>
        sciany(auto, 0.25, 1.35, kolor, BARWY_BRYL.linia) +
        `<path d="${d(auto, 1.35)}" fill="${kolor}" stroke="${BARWY_BRYL.linia}" stroke-width="${gr(0.5)}"/>`,
    });
  }
  for (const [x, y] of w?.drzewa ?? []) {
    const r = 1.7 + los() * 0.9;
    const wys = 2.6 + los() * 1.4;
    obiekty.push({
      rzut: naLinie([prostokat(x - 0.3, y - 0.3, x + 0.3, y + 0.3)])[0] as Linia,
      rysuj: () => {
        const [a, b] = P([x, y]);
        const [, t] = P([x, y], wys + r);
        const R = r * skala;
        return `<path d="M${f(a)} ${f(b)}L${f(a)} ${f(t)}" stroke="#7a6a58" stroke-width="${gr(1.6)}"/><circle cx="${f(a)}" cy="${f(t)}" r="${f(R)}" fill="${BARWY_BRYL.drzewo}" stroke="${BARWY_BRYL.drzewoCien}" stroke-width="${gr(0.7)}"/><circle cx="${f(a + R * 0.25)}" cy="${f(t + R * 0.3)}" r="${f(R * 0.62)}" fill="${BARWY_BRYL.drzewoCien}" fill-opacity=".35"/>`;
      },
    });
  }
  for (const i of kolejnosc(obiekty.map((x) => x.rzut.map((p): XY => [u(p), v(p)]))))
    c.push((obiekty[i] as Obiekt).rysuj());

  const N = P([0, 0]);
  const Np = P([0, 10]);
  const kat = (Math.atan2(Np[0] - N[0], N[1] - Np[1]) * 180) / Math.PI;
  c.push(
    `<g transform="translate(${W - 34} 40) rotate(${f(kat)})"><path d="M0 -20L6 10L0 5L-6 10Z" fill="${BARWY_BRYL.tusz}"/></g><text x="${W - 34}" y="72" font-size="12" font-weight="600" text-anchor="middle" fill="${BARWY_BRYL.tusz}">N</text>`,
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="Barlow, 'DIN Alternate', 'Segoe UI', sans-serif" role="img" aria-label="Aksonometria koncepcji"><defs><clipPath id="kadr3d"><rect width="${W}" height="${H}"/></clipPath></defs><rect width="${W}" height="${H}" fill="#ffffff"/><g clip-path="url(#kadr3d)">${c.join('')}</g></svg>`;
}

/** Najmniejszy wielokąt wypukły obejmujący punkty, przeciwnie do ruchu wskazówek zegara. */
function otoczka(punkty: Punkt[]): Pierscien {
  const p = [...punkty].sort((a, b) => a.x - b.x || a.y - b.y);
  const pol = (lista: Punkt[]) => {
    const w: Punkt[] = [];
    for (const q of lista) {
      for (;;) {
        const [a, b] = [w.at(-2), w.at(-1)];
        if (!a || !b || (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) > 0) break;
        w.pop();
      }
      w.push(q);
    }
    return w.slice(0, -1);
  };
  return [...pol(p), ...pol(p.reverse())];
}

interface Styl {
  os: number;
  szer: number;
  od: number;
  wys: number;
  balkony: boolean;
}
const STYLE: Record<string, Styl> = {
  wielorodzinna: { os: 3.3, szer: 1.5, od: 0.85, wys: 1.45, balkony: true },
  szeregowa: { os: 3.25, szer: 1.7, od: 0.85, wys: 1.45, balkony: false },
  blizniacza: { os: 3.6, szer: 1.8, od: 0.85, wys: 1.45, balkony: false },
  jednorodzinna: { os: 3.6, szer: 1.8, od: 0.85, wys: 1.45, balkony: false },
  biurowa: { os: 3, szer: 2.7, od: 0.75, wys: 2.1, balkony: false },
  handlowa: { os: 6, szer: 5.3, od: 0.2, wys: 3, balkony: false },
  magazynowa: { os: 1, szer: 0, od: 0, wys: 0, balkony: false },
};

/** Z południa, lekko z boku; przy wydłużonej działce w poprzek jej osi, żeby budynki się nie zasłaniały. */
function domyslnyAzymut(s: Scena): number {
  const p = s.obrys.flat();
  let os = { dl: 0, kat: 0 };
  for (const a of p)
    for (const b of p) {
      const dl = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (dl > os.dl) os = { dl, kat: Math.atan2(b[1] - a[1], b[0] - a[0]) };
    }
  let k = (os.kat * 180) / Math.PI;
  if (k > 90) k -= 180;
  if (k < -90) k += 180;
  return Math.max(-50, Math.min(50, Math.abs(k) > 60 ? 28 : k + 24));
}

const najdluzsza = (r: Linia): [XY, XY] => {
  let naj: [XY, XY] = [r[0] as XY, r[1] as XY];
  let m = 0;
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length] as XY;
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L > m) {
      m = L;
      naj = [p, q];
    }
  });
  return naj;
};

/** Prostokąt auta na środku stanowiska: krótszy i węższy niż samo stanowisko. */
function zmniejsz(p: Linia, wzdluz: number, wpoprzek: number): Linia {
  const [a, b, c] = p as [XY, XY, XY];
  const sr: XY = [(a[0] + c[0]) / 2, (a[1] + c[1]) / 2];
  const dluzszy = Math.hypot(b[0] - a[0], b[1] - a[1]) > Math.hypot(c[0] - b[0], c[1] - b[1]);
  const [k1, k2] = dluzszy ? [wzdluz, wpoprzek] : [wpoprzek, wzdluz];
  const e1: XY = [((b[0] - a[0]) / 2) * k1, ((b[1] - a[1]) / 2) * k1];
  const e2: XY = [((c[0] - b[0]) / 2) * k2, ((c[1] - b[1]) / 2) * k2];
  return [
    [sr[0] - e1[0] - e2[0], sr[1] - e1[1] - e2[1]],
    [sr[0] + e1[0] - e2[0], sr[1] + e1[1] - e2[1]],
    [sr[0] + e1[0] + e2[0], sr[1] + e1[1] + e2[1]],
    [sr[0] - e1[0] + e2[0], sr[1] - e1[1] + e2[1]],
  ];
}

function wstega(l: Linia, szer: number): Linia[] {
  const wynik: Linia[] = [];
  for (let i = 1; i < l.length; i++) {
    const [a, b] = [l[i - 1], l[i]] as [XY, XY];
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.01) continue;
    const [nx, ny] = [((b[1] - a[1]) / L) * (szer / 2), (-(b[0] - a[0]) / L) * (szer / 2)];
    const [dx, dy] = [((b[0] - a[0]) / L) * 1.5, ((b[1] - a[1]) / L) * 1.5];
    wynik.push([
      [a[0] + nx - dx, a[1] + ny - dy],
      [b[0] + nx + dx, b[1] + ny + dy],
      [b[0] - nx + dx, b[1] - ny + dy],
      [a[0] - nx - dx, a[1] - ny - dy],
    ]);
  }
  return wynik.map((r) => (poleXY(r) < 0 ? [...r].reverse() : r));
}

const sciemnij = (hex: string, ile: number): string =>
  `#${[1, 3, 5]
    .map((i) =>
      Math.round(Number.parseInt(hex.slice(i, i + 2), 16) * (1 - ile))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** Kolejność malowania od najdalszych: dla każdej pary rozstrzyga głębokość tam, gdzie się zasłaniają. */
function kolejnosc(rzuty: Linia[]): number[] {
  const n = rzuty.length;
  const zakres = rzuty.map((r) => [Math.min(...r.map((p) => p[0])), Math.max(...r.map((p) => p[0]))] as XY);
  const glebokosc = (r: Linia, x: number): XY => {
    let [a, b] = [Infinity, -Infinity];
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length] as XY;
      if (p[0] > x === q[0] > x) return;
      const y = p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0]);
      [a, b] = [Math.min(a, y), Math.max(b, y)];
    });
    return [a, b];
  };
  /** Obiekty, które trzeba namalować wcześniej, bo leżą dalej. */
  const dalsze: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++) {
      const [zi, zj] = [zakres[i], zakres[j]] as [XY, XY];
      const [a, b] = [Math.max(zi[0], zj[0]), Math.min(zi[1], zj[1])];
      if (b - a < 0.02) continue;
      const x = (a + b) / 2;
      const [gi, gj] = [glebokosc(rzuty[i] as Linia, x), glebokosc(rzuty[j] as Linia, x)];
      if (gi[0] + gi[1] > gj[0] + gj[1]) (dalsze[j] as number[]).push(i);
      else (dalsze[i] as number[]).push(j);
    }
  const stan = new Uint8Array(n);
  const wynik: number[] = [];
  const idz = (i: number) => {
    if (stan[i]) return;
    stan[i] = 1;
    for (const j of dalsze[i] as number[]) idz(j);
    wynik.push(i);
  };
  const srodek = rzuty.map((r) => r.reduce((s, p) => s + p[1], 0) / r.length);
  for (const i of [...rzuty.keys()].sort((a, b) => (srodek[b] as number) - (srodek[a] as number))) idz(i);
  return wynik;
}
