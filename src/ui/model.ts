import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  Color,
  CylinderGeometry,
  EdgesGeometry,
  ExtrudeGeometry,
  Group,
  IcosahedronGeometry,
  InstancedMesh,
  LineBasicMaterial,
  LineDashedMaterial,
  LineSegments,
  type Material,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  MeshStandardMaterial,
  type Object3D,
  Quaternion,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  Vector2,
  Vector3,
} from 'three';
import type { DachSceny, Linia, Scena, ScenaWariantu, XY } from '../render/scena.js';

export interface Paleta {
  tlo: string;
  teren: string;
  trawa: string;
  bryla: string;
  dach: string;
  linia: string;
  szklo: string;
  sasiad: string;
  sasiadLinia: string;
  /** Budynek na działce, który zostaje: ma być widać, że to nie koncepcja ani sąsiad. */
  zastany: string;
  droga: string;
  asfalt: string;
  chodnik: string;
  plac: string;
  czerwien: string;
  zielen: string;
  drzewo: string[];
  auta: string[];
}

export const JASNA: Paleta = {
  tlo: '#f4f6f7',
  teren: '#f4f6f7',
  trawa: '#cfe2bd',
  bryla: '#ffffff',
  dach: '#c3c9ce',
  linia: '#2a3238',
  szklo: '#5d7280',
  sasiad: '#dfe4e8',
  sasiadLinia: '#a9b3bb',
  zastany: '#e9d9b8',
  droga: '#dde1e5',
  asfalt: '#b9c0c6',
  chodnik: '#eceff1',
  plac: '#eebf6b',
  czerwien: '#d11f2f',
  zielen: '#4a8f3c',
  drzewo: ['#6f9d56', '#5f8e4a', '#83ad66'],
  auta: ['#eef1f3', '#9aa5ae', '#39434b', '#b23a3a', '#4d6f8f'],
};

/** Tryb ciemny jak światłokopia: granat papieru i jasne linie. */
export const CIEMNA: Paleta = {
  tlo: '#12304a',
  teren: '#12304a',
  trawa: '#3f7560',
  bryla: '#f2f7fa',
  dach: '#8d979f',
  linia: '#0a1c2d',
  szklo: '#5b7f9c',
  sasiad: '#3a5f7e',
  sasiadLinia: '#86abc7',
  zastany: '#8a7a58',
  droga: '#1d4362',
  asfalt: '#48708f',
  chodnik: '#5d86a6',
  plac: '#e0b052',
  czerwien: '#ff6469',
  zielen: '#8fe07a',
  drzewo: ['#6fae7c', '#5f9d70', '#83c08c'],
  auta: ['#dbe6ee', '#86a3ba', '#12283b', '#c25555', '#6fa0c6'],
};

const ksztalt = (r: Linia, dziury: Linia[] = []): Shape => {
  const s = new Shape(r.map(([x, y]) => new Vector2(x, y)));
  for (const d of dziury) s.holes.push(new Shape(d.map(([x, y]) => new Vector2(x, y))));
  return s;
};
const pole = (r: Linia) =>
  r.reduce((s, [x, y], i) => {
    const [a, b] = r[(i + 1) % r.length] as XY;
    return s + x * b - a * y;
  }, 0) / 2;

/** Zbiór pierścieni (obrysy przeciwnie do zegara, otwory zgodnie) → kształty z otworami. */
function ksztalty(o: Linia[]): Shape[] {
  const obrysy = o.filter((r) => pole(r) > 0);
  const dziury = o.filter((r) => pole(r) <= 0);
  return obrysy.map((r) =>
    ksztalt(
      r,
      dziury.filter((d) => wewnatrz(d[0] as XY, r)),
    ),
  );
}
function wewnatrz([x, y]: XY, r: Linia): boolean {
  let w = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [ax, ay] = r[i] as XY;
    const [bx, by] = r[j] as XY;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) w = !w;
  }
  return w;
}

const plasko = (o: Linia[], y: number, m: Material): Mesh => {
  const g = new ShapeGeometry(ksztalty(o));
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  const q = new Mesh(g, m);
  q.receiveShadow = true;
  q.userData.grunt = true;
  return q;
};
const bryla = (r: Linia, h: number, m: Material, y = 0): Mesh => {
  const g = new ExtrudeGeometry(ksztalt(r), { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2);
  g.translate(0, y, 0);
  const q = new Mesh(g, m);
  q.castShadow = true;
  q.receiveShadow = true;
  return q;
};
/** Dach stromy z gotowych ścian: połacie w kolorze pokrycia, szczyty jak mur. */
function dachStromy(d: DachSceny, polac: Material, mur: Material): Mesh[] {
  const siatka = (sciany: DachSceny['f'], m: Material): Mesh => {
    const xyz: number[] = [];
    for (const s of sciany)
      for (let i = 1; i + 1 < s.length; i++)
        for (const q of [s[0], s[i], s[i + 1]] as [number, number, number][]) xyz.push(q[0], q[2], -q[1]);
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(xyz), 3));
    g.computeVertexNormals();
    const q = new Mesh(g, m);
    q.castShadow = true;
    q.receiveShadow = true;
    return q;
  };
  return [siatka(d.f.slice(0, 2), polac), siatka(d.f.slice(2), mur)];
}
/** Okna dachowe leżące tuż nad połacią, co ok. 5 m: trójkąty w układzie widoku. */
function oknaPolaciowe(polacie: DachSceny['f']): number[] {
  const xyz: number[] = [];
  for (const [a, b, , d] of polacie as [number, number, number][][]) {
    if (!a || !b || !d) continue;
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const S = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
    const [szer, od, doo] = [0.5 / L, 1.3 / S, 2.6 / S];
    if (doo > 0.8) continue;
    const na = (t: number, u: number): [number, number, number] => [
      a[0] + (b[0] - a[0]) * t + (d[0] - a[0]) * u,
      a[2] + (d[2] - a[2]) * u + 0.06,
      -(a[1] + (b[1] - a[1]) * t + (d[1] - a[1]) * u),
    ];
    const ile = Math.max(1, Math.round(L / 5));
    for (let i = 0; i < ile; i++) {
      const t = (i + 0.5) / ile;
      const [p, q, r, s] = [na(t - szer, od), na(t + szer, od), na(t + szer, doo), na(t - szer, doo)];
      xyz.push(...p, ...q, ...r, ...p, ...r, ...s);
    }
  }
  return xyz;
}
const petla = (r: Linia, y: number, odsun = 0): number[] => {
  const w: number[] = [];
  r.forEach((p, i) => {
    const q = r[(i + 1) % r.length] as XY;
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]) || 1;
    const nx = ((q[1] - p[1]) / L) * odsun;
    const ny = (-(q[0] - p[0]) / L) * odsun;
    w.push(p[0] + nx, y, -(p[1] + ny), q[0] + nx, y, -(q[1] + ny));
  });
  return w;
};
const linie = (xyz: number[], m: LineBasicMaterial | LineDashedMaterial): LineSegments => {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(xyz), 3));
  const l = new LineSegments(g, m);
  if (m instanceof LineDashedMaterial) l.computeLineDistances();
  return l;
};

/** Pas o stałej szerokości wzdłuż łamanej: ulice wokół działki. */
function wstega(l: Linia, szer: number, y: number, m: Material): Mesh {
  const xyz: number[] = [];
  for (let i = 1; i < l.length; i++) {
    const [ax, ay] = l[i - 1] as XY;
    const [bx, by] = l[i] as XY;
    const L = Math.hypot(bx - ax, by - ay) || 1;
    const nx = ((by - ay) / L) * (szer / 2);
    const ny = (-(bx - ax) / L) * (szer / 2);
    const [a, b, c, d] = [
      [ax + nx, ay + ny],
      [bx + nx, by + ny],
      [bx - nx, by - ny],
      [ax - nx, ay - ny],
    ] as [XY, XY, XY, XY];
    for (const [p, q, r] of [
      [a, b, c],
      [a, c, d],
    ] as [XY, XY, XY][])
      for (const t of [p, q, r]) xyz.push(t[0], y, -t[1]);
    // Wypełnienie na załamaniach.
    const n = 10;
    for (let k = 0; k < n; k++) {
      const [s, e] = [(k / n) * 2 * Math.PI, ((k + 1) / n) * 2 * Math.PI];
      const R = szer / 2;
      xyz.push(
        bx,
        y,
        -by,
        bx + R * Math.cos(s),
        y,
        -(by + R * Math.sin(s)),
        bx + R * Math.cos(e),
        y,
        -(by + R * Math.sin(e)),
      );
    }
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(xyz), 3));
  g.computeVertexNormals();
  const n = g.getAttribute('normal');
  for (let i = 0; i < n.count; i++) n.setXYZ(i, 0, 1, 0);
  const q = new Mesh(g, m);
  q.receiveShadow = true;
  return q;
}

/** Losowość powtarzalna: ten sam wariant wygląda zawsze tak samo. */
function kostka(ziarno: number) {
  let s = ziarno;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

const OS_Y = new Vector3(0, 1, 0);
interface Egzemplarz {
  p: [number, number, number];
  kat: number;
  skala: [number, number, number];
  kolor?: string;
}
function wiele(g: BufferGeometry, m: Material, e: Egzemplarz[], cien = true): InstancedMesh {
  const q = new InstancedMesh(g, m, e.length);
  const M = new Matrix4();
  const obrot = new Quaternion();
  e.forEach((x, i) => {
    M.compose(new Vector3(...x.p), obrot.setFromAxisAngle(OS_Y, x.kat), new Vector3(...x.skala));
    q.setMatrixAt(i, M);
    if (x.kolor) q.setColorAt(i, new Color(x.kolor));
  });
  q.castShadow = cien;
  q.receiveShadow = true;
  return q;
}

/** Otoczenie wspólne dla wszystkich wariantów: działka, ulice, sąsiedzi. */
export function otoczenie(s: Scena, k: Paleta): Group {
  const g = new Group();
  const podwojny = (c: string) => new MeshLambertMaterial({ color: c, side: 2 });
  g.add(plasko(s.obrys, 0.02, podwojny(k.trawa)));
  for (const d of s.drogi) if (d.l.length > 1) g.add(wstega(d.l, 6, -0.03, podwojny(k.droga)));
  const mat = new MeshStandardMaterial({ color: k.sasiad, roughness: 1 });
  const kontur = new LineBasicMaterial({ color: k.sasiadLinia });
  const zastany = new MeshStandardMaterial({ color: k.zastany, roughness: 1 });
  const konturZastanego = new LineBasicMaterial({ color: k.linia });
  for (const b of s.sasiedzi) {
    const q = bryla(b.r, b.h, b.w ? zastany : mat);
    g.add(q, new LineSegments(new EdgesGeometry(q.geometry, 30), b.w ? konturZastanego : kontur));
  }
  // Granica działki: gruba kreska z wąskich ścianek, bo WebGL nie rysuje grubych linii.
  const gran = new MeshLambertMaterial({ color: k.linia });
  const odcinki: Egzemplarz[] = [];
  for (const r of s.obrys)
    r.forEach((p, i) => {
      const q = r[(i + 1) % r.length] as XY;
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const n = Math.max(1, Math.round(L / 3.4));
      for (let j = 0; j < n; j++) {
        const t = (j + 0.5) / n;
        odcinki.push({
          p: [p[0] + (q[0] - p[0]) * t, 0.12, -(p[1] + (q[1] - p[1]) * t)],
          kat: Math.atan2(q[1] - p[1], q[0] - p[0]),
          skala: [(L / n) * 0.72, 0.16, 0.26],
        });
      }
    });
  g.add(wiele(new BoxGeometry(1, 1, 1), gran, odcinki, false));
  const zabudowa = new LineDashedMaterial({ color: k.czerwien, dashSize: 1.4, gapSize: 0.9 });
  g.add(
    linie(
      s.obszar.flatMap((r) => petla(r, 0.2)),
      zabudowa,
    ),
  );
  return g;
}

/** Wygląd elewacji: rozstaw osi, szerokość i wysokość okna oraz jego środek nad podłogą [m]. */
const ELEWACJE: Record<string, { os: number; szer: number; wys: number; srodek: number; balkony: boolean }> = {
  wielorodzinna: { os: 3.3, szer: 1.5, wys: 1.45, srodek: 1.55, balkony: true },
  szeregowa: { os: 3.25, szer: 1.8, wys: 1.5, srodek: 1.5, balkony: false },
  blizniacza: { os: 3.6, szer: 1.8, wys: 1.5, srodek: 1.5, balkony: false },
  jednorodzinna: { os: 3.6, szer: 1.9, wys: 1.5, srodek: 1.5, balkony: false },
  biurowa: { os: 3, szer: 2.75, wys: 2.1, srodek: 1.75, balkony: false },
  handlowa: { os: 6, szer: 5.4, wys: 3, srodek: 1.7, balkony: false },
  magazynowa: { os: 1, szer: 0, wys: 0, srodek: 0, balkony: false },
};

/** Bramy dokowe co 5 m na ścianie, przy której leży plac manewrowy. */
function bramy(hala: Linia, plac: Linia): Egzemplarz[] {
  const wynik: Egzemplarz[] = [];
  hala.forEach((p, i) => {
    const e = hala[(i + 1) % hala.length] as XY;
    const L = Math.hypot(e[0] - p[0], e[1] - p[1]);
    const przyPlacu = [p, e].every((q) => plac.some((r) => Math.hypot(r[0] - q[0], r[1] - q[1]) < 0.5));
    if (L < 15 || !przyPlacu) return;
    const n: XY = [(e[1] - p[1]) / L, -(e[0] - p[0]) / L];
    for (let k = 0; k < Math.floor((L - 4) / 5); k++) {
      const t = (4.5 + k * 5) / L;
      wynik.push({
        p: [p[0] + (e[0] - p[0]) * t + n[0] * 0.06, 2.6, -(p[1] + (e[1] - p[1]) * t + n[1] * 0.06)],
        kat: Math.atan2(e[1] - p[1], e[0] - p[0]),
        skala: [3, 3, 0.14],
      });
    }
  });
  return wynik;
}

/** Prawdziwy budynek nałożony na koncepcję: przejrzysta czerwona bryła z wyraźnymi krawędziami. */
export function stojacy(b: NonNullable<Scena['stoi']>, k: Paleta): Group {
  const g = new Group();
  const m = new MeshLambertMaterial({
    color: k.czerwien,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    // Ściany obu budynków bywają w tym samym miejscu; bez przesunięcia obraz migocze.
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -8,
  });
  const kreska = new LineBasicMaterial({ color: k.czerwien });
  for (const q of b) {
    const x = bryla(q.r, q.h, m);
    x.castShadow = false;
    g.add(x, new LineSegments(new EdgesGeometry(x.geometry, 20), kreska));
  }
  return g;
}

export interface ModelWariantu {
  grupa: Group;
  /** Bryły budynków: za nimi chowają się podpisy boków. */
  zaslony: Mesh[];
  garaz: Group;
  slonce: Group;
}

export function modelWariantu(s: Scena, w: ScenaWariantu, k: Paleta): ModelWariantu {
  const g = new Group();
  const los = kostka(20261223);
  const mata = (c: string) => new MeshLambertMaterial({ color: c, side: 2 });

  if (w.chodniki.length) g.add(plasko(w.chodniki, 0.05, mata(k.chodnik)));
  if (w.jezdnie.length) for (const j of w.jezdnie) g.add(plasko([j], 0.07, mata(k.asfalt)));
  if (w.rampa) g.add(plasko([w.rampa], 0.08, mata(k.asfalt)));
  if (w.stanowiska.length) {
    for (const p of w.stanowiska) g.add(plasko([p], 0.08, mata(k.asfalt)));
    g.add(
      linie(
        w.stanowiska.flatMap((p) => petla(p, 0.12)),
        new LineBasicMaterial({ color: k.bryla }),
      ),
    );
    const auta: Egzemplarz[] = [];
    const kabiny: Egzemplarz[] = [];
    for (const p of w.stanowiska) {
      if (los() < 0.38) continue;
      const [a, b, c] = p as [XY, XY, XY];
      const dl1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const dl2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
      const [od, doo] = dl1 > dl2 ? [a, b] : [b, c];
      const kat = Math.atan2(doo[1] - od[1], doo[0] - od[0]);
      const x = p.reduce((q, v) => q + v[0], 0) / p.length;
      const y = p.reduce((q, v) => q + v[1], 0) / p.length;
      const kolor = k.auta[Math.floor(los() * k.auta.length)] as string;
      auta.push({ p: [x, 0.62, -y], kat, skala: [4.2, 0.8, 1.75], kolor });
      kabiny.push({
        p: [x - Math.cos(kat) * 0.15, 1.2, -(y - Math.sin(kat) * 0.15)],
        kat,
        skala: [2.2, 0.55, 1.5],
        kolor,
      });
    }
    const box = new BoxGeometry(1, 1, 1);
    if (auta.length) g.add(wiele(box, new MeshLambertMaterial(), auta), wiele(box, new MeshLambertMaterial(), kabiny));
  }
  if (w.plac) {
    g.add(plasko([w.plac], 0.09, mata(k.plac)));
    const x = w.plac.reduce((q, v) => q + v[0], 0) / w.plac.length;
    const y = w.plac.reduce((q, v) => q + v[1], 0) / w.plac.length;
    g.add(
      wiele(new BoxGeometry(1, 1, 1), new MeshLambertMaterial(), [
        { p: [x - 1.4, 0.9, -y], kat: 0.4, skala: [1.3, 1.8, 1.3], kolor: k.czerwien },
        { p: [x + 1.3, 0.25, -y + 0.8], kat: 0.1, skala: [1.8, 0.4, 1.8], kolor: k.bryla },
        { p: [x + 0.4, 0.7, -y - 1.6], kat: 0.9, skala: [2.4, 0.15, 0.3], kolor: k.szklo },
      ]),
    );
  }
  if (w.rekreacja) g.add(plasko([w.rekreacja], 0.09, mata(k.chodnik)));
  if (w.odpady) g.add(bryla(w.odpady, 2.3, new MeshLambertMaterial({ color: k.szklo })));

  const mur = new MeshStandardMaterial({ color: k.bryla, roughness: 0.95 });
  const pokrycie = new MeshStandardMaterial({ color: k.dach, roughness: 0.9, side: 2 });
  const murSzczytu = new MeshStandardMaterial({ color: k.bryla, roughness: 0.95, side: 2 });
  const kreska = new LineBasicMaterial({ color: k.linia });
  const styl = (ELEWACJE[w.rodzaj] ?? ELEWACJE.wielorodzinna) as (typeof ELEWACJE)[string];
  const stropy: number[] = [];
  const okna: Egzemplarz[] = [];
  const balkony: Egzemplarz[] = [];
  const nadbudowki: Egzemplarz[] = [];
  const zaslony: Mesh[] = [];
  for (const b of w.bryly) {
    // Gdy ostatnia kondygnacja jest cofnięta, budynek to dwie bryły: trzon i nadbudowa z tarasem dookoła.
    const dach = b.d ? b.d.o : b.g ? b.c + (b.n - 1) * b.k : b.h;
    const czesci: { r: Linia; z0: number; z1: number; od: number; doo: number }[] = [
      { r: b.r, z0: 0, z1: dach, od: 0, doo: b.g || b.d?.p ? b.n - 1 : b.n },
      ...(b.g ? [{ r: b.g, z0: dach, z1: b.h, od: b.n - 1, doo: b.n }] : []),
    ];
    for (const cz of czesci) {
      const q = bryla(cz.r, cz.z1 - cz.z0, mur, cz.z0);
      zaslony.push(q);
      g.add(q, new LineSegments(new EdgesGeometry(q.geometry, 20), kreska));
      for (let i = cz.od + 1; i <= cz.doo; i++) stropy.push(...petla(cz.r, b.c + i * b.k, 0.03));
      cz.r.forEach((p, i) => {
        const e = cz.r[(i + 1) % cz.r.length] as XY;
        const L = Math.hypot(e[0] - p[0], e[1] - p[1]);
        if (L < 4 || (cz.r === b.r && b.s?.includes(i))) return;
        const kat = Math.atan2(e[1] - p[1], e[0] - p[0]);
        const n: XY = [(e[1] - p[1]) / L, -(e[0] - p[0]) / L];
        const osi = styl.szer ? Math.max(1, Math.floor((L - 1) / styl.os)) : 0;
        for (let o = 0; o < osi; o++) {
          const t = (o + 0.5) / osi;
          const x = p[0] + (e[0] - p[0]) * t;
          const y = p[1] + (e[1] - p[1]) * t;
          // Balkony od stron, na które świeci słońce, w co drugiej osi.
          const balkon = styl.balkony && n[1] < 0.35 && o % 2 === 0 && L > 9 && cz.r === b.r;
          for (let f = cz.od; f < cz.doo; f++) {
            const poziom = b.c + f * b.k;
            const wys = balkon && f > 0 ? 2.15 : styl.wys;
            okna.push({
              p: [x + n[0] * 0.04, poziom + (balkon && f > 0 ? 1.12 : styl.srodek), -(y + n[1] * 0.04)],
              kat,
              skala: [balkon ? 2.2 : styl.szer, wys, 0.08],
            });
            if (balkon && f > 0) {
              balkony.push({ p: [x + n[0] * 0.72, poziom, -(y + n[1] * 0.72)], kat, skala: [3, 0.16, 1.4] });
              balkony.push({ p: [x + n[0] * 1.4, poziom + 0.55, -(y + n[1] * 1.4)], kat, skala: [3, 1, 0.06] });
            }
          }
        }
      });
    }
    if (b.d) {
      const czesciDachu = dachStromy(b.d, pokrycie, murSzczytu);
      zaslony.push(...czesciDachu);
      for (const q of czesciDachu) g.add(q);
      g.add(
        linie(
          b.d.f.slice(0, 2).flatMap((s) =>
            s.flatMap((p, i) => {
              const q = s[(i + 1) % s.length] as [number, number, number];
              return [p[0], p[2] + 0.02, -p[1], q[0], q[2] + 0.02, -q[1]];
            }),
          ),
          kreska,
        ),
      );
      // Poddasze doświetlają okna w połaciach i w szczytach.
      if (b.d.p) {
        const polaciowe = oknaPolaciowe(b.d.f.slice(0, 2));
        if (polaciowe.length) {
          const szyba = new BufferGeometry();
          szyba.setAttribute('position', new BufferAttribute(new Float32Array(polaciowe), 3));
          szyba.computeVertexNormals();
          g.add(new Mesh(szyba, new MeshStandardMaterial({ color: k.szklo, roughness: 0.35, side: 2 })));
        }
        for (const [a, e, szczyt] of b.d.f.slice(2) as [number, number, number][][]) {
          if (!a || !e || !szczyt) continue;
          const L = Math.hypot(e[0] - a[0], e[1] - a[1]);
          const wys = Math.min(1.5, 0.35 * (szczyt[2] - a[2]));
          if (L < 5 || wys < 0.7) continue;
          const n: XY = [(e[1] - a[1]) / L, -(e[0] - a[0]) / L];
          okna.push({
            p: [(a[0] + e[0]) / 2 + n[0] * 0.04, a[2] + 0.2 + wys / 2, -((a[1] + e[1]) / 2 + n[1] * 0.04)],
            kat: Math.atan2(e[1] - a[1], e[0] - a[0]),
            skala: [1.8, wys, 0.08],
          });
        }
      }
    }
    if (b.p) okna.push(...bramy(b.r, b.p));
    // Balustrada tarasu wokół cofniętej góry.
    if (b.g)
      b.r.forEach((p, i) => {
        const e = b.r[(i + 1) % b.r.length] as XY;
        const L = Math.hypot(e[0] - p[0], e[1] - p[1]);
        balkony.push({
          p: [(p[0] + e[0]) / 2, dach + 0.5, -(p[1] + e[1]) / 2],
          kat: Math.atan2(e[1] - p[1], e[0] - p[0]),
          skala: [L, 1, 0.1],
        });
      });
    if (b.z) g.add(plasko([b.r], b.h + 0.06, mata(k.trawa)));
    if (!b.d && (w.rodzaj === 'wielorodzinna' || w.rodzaj === 'biurowa')) {
      const x = b.r.reduce((a, v) => a + v[0], 0) / b.r.length;
      const y = b.r.reduce((a, v) => a + v[1], 0) / b.r.length;
      const [p, e] = najdluzsza(b.r);
      if (wewnatrz([x, y], b.r))
        nadbudowki.push({ p: [x, b.h + 0.6, -y], kat: Math.atan2(e[1] - p[1], e[0] - p[0]), skala: [4, 1.6, 2.6] });
    }
  }
  g.add(linie(stropy, new LineBasicMaterial({ color: k.linia, transparent: true, opacity: 0.35 })));
  const box = new BoxGeometry(1, 1, 1);
  g.add(wiele(box, new MeshStandardMaterial({ color: k.szklo, roughness: 0.35, metalness: 0.1 }), okna, false));
  if (balkony.length) g.add(wiele(box, mur, balkony));
  if (nadbudowki.length) g.add(wiele(box, mur, nadbudowki));

  const korony: Egzemplarz[] = [];
  const pnie: Egzemplarz[] = [];
  for (const [x, y] of w.drzewa) {
    const r = 1.5 + los() * 0.9;
    const h = 2.4 + los() * 1.2;
    korony.push({
      p: [x, h + r * 0.6, -y],
      kat: los() * 6,
      skala: [r, r * 1.15, r],
      kolor: k.drzewo[Math.floor(los() * k.drzewo.length)] as string,
    });
    pnie.push({ p: [x, h / 2, -y], kat: 0, skala: [0.14, h, 0.14] });
  }
  if (korony.length)
    g.add(
      wiele(new IcosahedronGeometry(1, 1), new MeshLambertMaterial({ flatShading: true }), korony),
      wiele(new CylinderGeometry(1, 1, 1, 6), new MeshLambertMaterial({ color: '#6b5a48' }), pnie),
    );

  const garaz = new Group();
  if (w.garaz) {
    const gl = 3.1 * Math.max(1, w.miejsca.poziomy);
    for (const r of w.garaz) {
      if (pole(r) <= 0) continue;
      const q = bryla(
        r,
        gl,
        new MeshLambertMaterial({ color: k.szklo, transparent: true, opacity: 0.35, depthWrite: false }),
        -gl,
      );
      q.castShadow = false;
      garaz.add(q, new LineSegments(new EdgesGeometry(q.geometry, 20), new LineBasicMaterial({ color: k.linia })));
    }
    g.add(
      linie(
        w.garaz.flatMap((r) => petla(r, 0.16)),
        new LineDashedMaterial({ color: k.linia, dashSize: 1.1, gapSize: 0.8 }),
      ),
    );
  }

  const slonce = new Group();
  if (w.slonce.length) {
    slonce.add(
      wiele(
        new SphereGeometry(0.75, 12, 8),
        new MeshLambertMaterial(),
        w.slonce.map(([x, y, h]) => ({
          p: [x, 1.6, -y],
          kat: 0,
          skala: [1, 1, 1],
          kolor: h + 0.01 >= s.godzinySlonca ? k.zielen : k.czerwien,
        })),
        false,
      ),
    );
  }
  return { grupa: g, zaslony, garaz, slonce };
}

const najdluzsza = (r: Linia): [XY, XY] =>
  r.reduce<[XY, XY]>(
    (naj, p, i) => {
      const q = r[(i + 1) % r.length] as XY;
      return Math.hypot(q[0] - p[0], q[1] - p[1]) > Math.hypot(naj[1][0] - naj[0][0], naj[1][1] - naj[0][1])
        ? [p, q]
        : naj;
    },
    [r[0] as XY, r[1] as XY],
  );

export function zwolnij(o: Object3D): void {
  o.traverse((x) => {
    const m = x as Mesh;
    m.geometry?.dispose();
    for (const y of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) y.dispose();
  });
}
