import earcut from 'earcut';
import type { Analiza } from '../analiza.js';
import { type Punkt3, polacie } from '../engine/dach.js';
import { pietra } from '../engine/pietra.js';
import type { Wariant } from '../engine/typy.js';
import { type Obszar, type Pierscien, type Punkt, polePierscienia } from '../geo/geometria.js';
import { zastrzezenie } from '../tools/podpis.js';

/** glTF 2.0 binarny (GLB): otwiera go Blender, SketchUp, Rhino, Windows 3D i przeglądarki. Metry, oś Y w górę. */
interface Siatka {
  nazwa: string;
  material: string;
  xyz: number[];
  normalne: number[];
}

const MATERIALY: Record<string, [number, number, number, number]> = {
  teren: [0.72, 0.82, 0.62, 1],
  budynek: [0.96, 0.96, 0.95, 1],
  dach: [0.55, 0.35, 0.29, 1],
  sasiad: [0.75, 0.78, 0.8, 1],
  asfalt: [0.55, 0.59, 0.62, 1],
  miejsce: [0.85, 0.87, 0.89, 1],
  plac: [0.9, 0.7, 0.36, 1],
  garaz: [0.35, 0.45, 0.52, 0.45],
};

class Budowniczy {
  siatki: Siatka[] = [];
  private s(nazwa: string, material: string): Siatka {
    const x = { nazwa, material, xyz: [], normalne: [] };
    this.siatki.push(x);
    return x;
  }
  /** Bryła o podstawie `r` od `z0` do `z1`; współrzędne (wschód, wysokość, −północ). */
  bryla(nazwa: string, material: string, pierscienie: Obszar, z0: number, z1: number): void {
    const q = this.s(nazwa, material);
    for (const r of pierscienie) {
      const t = earcut(r.flatMap((p) => [p.x, p.y]));
      const pkt = (i: number, z: number) => [(r[i] as Punkt).x, z, -(r[i] as Punkt).y];
      for (let i = 0; i < t.length; i += 3) {
        const [a, b, c] = [t[i], t[i + 1], t[i + 2]] as [number, number, number];
        const [A, B, C] = [r[a], r[b], r[c]] as [Punkt, Punkt, Punkt];
        const lewo = (B.x - A.x) * (C.y - A.y) - (C.x - A.x) * (B.y - A.y) > 0;
        const [u, v, w] = lewo ? [a, b, c] : [a, c, b];
        q.xyz.push(...pkt(u, z1), ...pkt(v, z1), ...pkt(w, z1));
        q.normalne.push(0, 1, 0, 0, 1, 0, 0, 1, 0);
        if (z1 > z0) {
          q.xyz.push(...pkt(u, z0), ...pkt(w, z0), ...pkt(v, z0));
          q.normalne.push(0, -1, 0, 0, -1, 0, 0, -1, 0);
        }
      }
      if (z1 <= z0) continue;
      for (let i = 0; i < r.length; i++) {
        const j = (i + 1) % r.length;
        const [A, B] = [r[i], r[j]] as [Punkt, Punkt];
        const L = Math.hypot(B.x - A.x, B.y - A.y) || 1;
        const n = [(B.y - A.y) / L, 0, (B.x - A.x) / L];
        q.xyz.push(...pkt(i, z0), ...pkt(j, z0), ...pkt(j, z1), ...pkt(i, z0), ...pkt(j, z1), ...pkt(i, z1));
        for (let k = 0; k < 6; k++) q.normalne.push(...n);
      }
    }
    if (!q.xyz.length) this.siatki.pop();
  }
  /** Płaskie ściany w przestrzeni, każda widziana od zewnątrz przeciwnie do ruchu wskazówek zegara. */
  sciany(nazwa: string, material: string, sciany: Punkt3[][]): void {
    const q = this.s(nazwa, material);
    for (const s of sciany)
      for (let i = 1; i + 1 < s.length; i++) {
        const [a, b, c] = [s[0], s[i], s[i + 1]].map((p) => [(p as Punkt3).x, (p as Punkt3).z, -(p as Punkt3).y]) as [
          number[],
          number[],
          number[],
        ];
        const [u, v] = [b, c].map((p) => p.map((x, k) => x - (a[k] as number))) as [number[], number[]];
        const [u0, u1, u2, v0, v1, v2] = [...u, ...v] as [number, number, number, number, number, number];
        const n = [u1 * v2 - u2 * v1, u2 * v0 - u0 * v2, u0 * v1 - u1 * v0];
        const L = Math.hypot(...n) || 1;
        q.xyz.push(...a, ...b, ...c);
        for (let k = 0; k < 3; k++) q.normalne.push(...n.map((x) => x / L));
      }
  }
}

export function glb(a: Analiza, w: Wariant | undefined, podpis = zastrzezenie()): Buffer {
  const b = new Budowniczy();
  const d = a.wynik.dzialka;
  const plaskie = (o: Obszar | undefined) => (o ?? []).filter((r) => polePierscienia(r) > 0.2);
  b.bryla('Działka', 'teren', d.obrys, -0.3, 0);
  (a.teren.osm?.budynki ?? []).forEach((s, i) => {
    b.bryla(`Sąsiad ${i + 1}`, 'sasiad', s.rzut, 0, s.wysokosc);
  });
  (w?.bryly ?? []).forEach((q, i) => {
    // Każda kondygnacja osobno, żeby dało się je chować i edytować.
    pietra(q).forEach((p, k) => {
      b.bryla(`Budynek ${i + 1}, kondygnacja ${k + 1}`, 'budynek', [p.rzut], p.z0, p.z1);
    });
    if (q.dach) {
      const { polacie: dwie, szczyty } = polacie(q.rzut, q.dach.okap, q.wysokosc);
      b.sciany(`Budynek ${i + 1}, dach`, 'dach', dwie);
      b.sciany(`Budynek ${i + 1}, szczyty`, 'budynek', szczyty);
    }
    if (q.zielonyDach) b.bryla(`Budynek ${i + 1}, zielony dach`, 'teren', [q.rzut], q.wysokosc, q.wysokosc + 0.15);
  });
  const t = w?.teren;
  if (t) {
    b.bryla(
      'Jezdnie',
      'asfalt',
      plaskie([
        ...(w?.bryly ?? []).flatMap((q) => (q.plac ? [q.plac] : [])),
        ...t.parkingi.map((p) => p.manewrowa),
        ...t.dojazdy,
        ...(t.garaz?.wjazd ? [t.garaz.wjazd] : []),
      ]),
      0.02,
      0.02,
    );
    b.bryla('Miejsca postojowe', 'miejsce', plaskie(t.parkingi.flatMap((p) => p.stanowiska)), 0.03, 0.03);
    b.bryla('Dojścia', 'miejsce', plaskie(t.dojscia), 0.02, 0.02);
    if (t.placZabaw) b.bryla('Plac zabaw', 'plac', [t.placZabaw], 0.04, 0.04);
    if (t.odpady) b.bryla('Odpady', 'sasiad', [t.odpady], 0, 2.2);
    if (t.garaz)
      b.bryla(
        'Garaż podziemny',
        'garaz',
        t.garaz.obrys.filter((r) => polePierscienia(r) > 1),
        -3.1 * t.garaz.poziomy - 0.35,
        -0.35,
      );
  }

  const nazwyMat = Object.keys(MATERIALY);
  const dane: Buffer[] = [];
  let poz = 0;
  const widoki: object[] = [];
  const akcesory: object[] = [];
  const dodaj = (v: number[], granice: boolean): number => {
    const f = Buffer.from(new Float32Array(v).buffer);
    widoki.push({ buffer: 0, byteOffset: poz, byteLength: f.length, target: 34962 });
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    if (granice)
      for (let i = 0; i < v.length; i++) {
        const x = Math.fround(v[i] as number);
        const k = i % 3;
        min[k] = Math.min(min[k] as number, x);
        max[k] = Math.max(max[k] as number, x);
      }
    akcesory.push({
      bufferView: widoki.length - 1,
      componentType: 5126,
      count: v.length / 3,
      type: 'VEC3',
      ...(granice ? { min, max } : {}),
    });
    dane.push(f);
    poz += f.length;
    return akcesory.length - 1;
  };
  const meshes = b.siatki.map((s) => ({
    name: s.nazwa,
    primitives: [
      {
        attributes: { POSITION: dodaj(s.xyz, true), NORMAL: dodaj(s.normalne, false) },
        material: nazwyMat.indexOf(s.material),
      },
    ],
  }));
  const json = {
    asset: { version: '2.0', generator: 'Działkowiec MCP', copyright: 'Otoczenie: © współtwórcy OpenStreetMap, GUGiK' },
    scene: 0,
    scenes: [{ name: a.teren.nazwa, nodes: b.siatki.map((_, i) => i) }],
    nodes: b.siatki.map((s, i) => ({ mesh: i, name: s.nazwa })),
    meshes,
    materials: nazwyMat.map((m) => {
      const k = MATERIALY[m] as [number, number, number, number];
      return {
        name: m,
        doubleSided: true,
        pbrMetallicRoughness: { baseColorFactor: k, metallicFactor: 0, roughnessFactor: 0.9 },
        ...(k[3] < 1 ? { alphaMode: 'BLEND' } : {}),
      };
    }),
    bufferViews: widoki,
    accessors: akcesory,
    buffers: [{ byteLength: poz }],
    extras: { zastrzezenie: podpis, uklad: 'EPSG:2180', poczatek: [d.poczatek.x, d.poczatek.y] },
  };
  const dopelnij = (x: Buffer, znak: number) => Buffer.concat([x, Buffer.alloc((4 - (x.length % 4)) % 4, znak)]);
  const j = dopelnij(Buffer.from(JSON.stringify(json)), 0x20);
  const bin = dopelnij(Buffer.concat(dane), 0);
  const nagl = Buffer.alloc(12);
  nagl.write('glTF', 0, 'latin1');
  nagl.writeUInt32LE(2, 4);
  nagl.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  const kawalek = (x: Buffer, typ: number) => {
    const h = Buffer.alloc(8);
    h.writeUInt32LE(x.length, 0);
    h.writeUInt32LE(typ, 4);
    return [h, x];
  };
  return Buffer.concat([nagl, ...kawalek(j, 0x4e4f534a), ...kawalek(bin, 0x004e4942)]);
}
export type { Pierscien };
