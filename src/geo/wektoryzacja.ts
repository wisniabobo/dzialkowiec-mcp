import type { Pierscien, Punkt } from './geometria.js';

/**
 * Odtwarza obrysy z rysunku konturowego: linie dzielą obraz na pola, a pola odcięte od brzegu
 * obrazu to wnętrza obiektów. Zwraca pierścienie w pikselach (oś y w dół).
 */
export function obrysyZKonturow(linia: Uint8Array, w: number, h: number, minPikseli: number): Pierscien[] {
  const NA_ZEWNATRZ = -1;
  const etykieta = new Int32Array(w * h);
  const stos: number[] = [];
  const zalej = (start: number, znak: number): number => {
    let ile = 0;
    stos.push(start);
    etykieta[start] = znak;
    while (stos.length) {
      const i = stos.pop() as number;
      ile++;
      const x = i % w;
      if (x > 0) dodaj(i - 1, znak);
      if (x < w - 1) dodaj(i + 1, znak);
      if (i >= w) dodaj(i - w, znak);
      if (i < w * (h - 1)) dodaj(i + w, znak);
    }
    return ile;
  };
  const dodaj = (i: number, znak: number) => {
    if (linia[i] || etykieta[i]) return;
    etykieta[i] = znak;
    stos.push(i);
  };
  for (let x = 0; x < w; x++)
    for (const i of [x, (h - 1) * w + x]) if (!linia[i] && !etykieta[i]) zalej(i, NA_ZEWNATRZ);
  for (let y = 0; y < h; y++)
    for (const i of [y * w, y * w + w - 1]) if (!linia[i] && !etykieta[i]) zalej(i, NA_ZEWNATRZ);

  const wynik: Pierscien[] = [];
  let nr = 0;
  for (let i = 0; i < w * h; i++) {
    if (linia[i] || etykieta[i]) continue;
    if (zalej(i, ++nr) < minPikseli) continue;
    const r = brzeg(etykieta, w, h, nr);
    if (r.length >= 4) wynik.push(r);
  }
  return wynik;
}

/** Najdłuższa pętla krawędzi pikseli danej etykiety, czyli obrys zewnętrzny. */
function brzeg(etykieta: Int32Array, w: number, h: number, nr: number): Pierscien {
  const W = w + 1;
  const dalej = new Map<number, number[]>();
  const krawedz = (a: number, b: number) => {
    const l = dalej.get(a);
    if (l) l.push(b);
    else dalej.set(a, [b]);
  };
  const jest = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && etykieta[y * w + x] === nr;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!jest(x, y)) continue;
      const p = y * W + x;
      if (!jest(x, y - 1)) krawedz(p, p + 1);
      if (!jest(x + 1, y)) krawedz(p + 1, p + W + 1);
      if (!jest(x, y + 1)) krawedz(p + W + 1, p + W);
      if (!jest(x - 1, y)) krawedz(p + W, p);
    }
  let naj: number[] = [];
  while (dalej.size) {
    const start = dalej.keys().next().value as number;
    const petla: number[] = [];
    let i = start;
    do {
      petla.push(i);
      const l = dalej.get(i);
      if (!l) break;
      const n = l.pop() as number;
      if (!l.length) dalej.delete(i);
      i = n;
    } while (i !== start);
    if (petla.length > naj.length) naj = petla;
  }
  return naj.map((i) => ({ x: i % W, y: Math.floor(i / W) }));
}

/** Upraszczanie Douglasa–Peuckera dla pierścienia: schodki pikseli zamienia w proste ściany. */
export function wygladz(r: Pierscien, eps: number): Pierscien {
  if (r.length < 5) return r;
  // Dwa najdalsze punkty dzielą pierścień na dwie łamane.
  const a = 0;
  let b = 0;
  let d = 0;
  r.forEach((p, i) => {
    const q = Math.hypot(p.x - (r[0] as Punkt).x, p.y - (r[0] as Punkt).y);
    if (q > d) {
      d = q;
      b = i;
    }
  });
  const uprosc = (l: Punkt[]): Punkt[] => {
    const p = l[0] as Punkt;
    const q = l[l.length - 1] as Punkt;
    const L = Math.hypot(q.x - p.x, q.y - p.y) || 1;
    let naj = 0;
    let k = -1;
    for (let i = 1; i < l.length - 1; i++) {
      const v = l[i] as Punkt;
      const odl = Math.abs((q.x - p.x) * (p.y - v.y) - (p.x - v.x) * (q.y - p.y)) / L;
      if (odl > naj) {
        naj = odl;
        k = i;
      }
    }
    return naj <= eps ? [p, q] : [...uprosc(l.slice(0, k + 1)).slice(0, -1), ...uprosc(l.slice(k))];
  };
  return [...uprosc(r.slice(a, b + 1)).slice(0, -1), ...uprosc([...r.slice(b), r[0] as Punkt]).slice(0, -1)];
}
