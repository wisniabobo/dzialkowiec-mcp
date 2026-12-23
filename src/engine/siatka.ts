import { type Obszar, type Pierscien, type Prostokat, type Punkt, prostokat, ramkaObszaru } from '../geo/geometria.js';

/** Siatka kwadratowych pól nad działką. Maski to `Uint8Array` o wartościach 0/1. */
export class Siatka {
  readonly w: number;
  readonly h: number;
  constructor(
    readonly ramka: Prostokat,
    readonly pole: number,
  ) {
    this.w = Math.max(1, Math.ceil((ramka.maxX - ramka.minX) / pole));
    this.h = Math.max(1, Math.ceil((ramka.maxY - ramka.minY) / pole));
  }

  static dla(o: Obszar, maksPol = 60_000): Siatka {
    const r = ramkaObszaru(o);
    const p = (r.maxX - r.minX) * (r.maxY - r.minY);
    const rozmiar = [0.5, 1, 2, 4].find((k) => p / (k * k) <= maksPol) ?? 8;
    return new Siatka(r, rozmiar);
  }

  srodek(i: number): Punkt {
    return {
      x: this.ramka.minX + ((i % this.w) + 0.5) * this.pole,
      y: this.ramka.minY + (Math.floor(i / this.w) + 0.5) * this.pole,
    };
  }

  indeks(p: Punkt): number {
    const x = Math.min(this.w - 1, Math.max(0, Math.floor((p.x - this.ramka.minX) / this.pole)));
    const y = Math.min(this.h - 1, Math.max(0, Math.floor((p.y - this.ramka.minY) / this.pole)));
    return y * this.w + x;
  }

  /** Pola, których środek leży w obszarze (otwory są uwzględnione). */
  maska(o: Obszar): Uint8Array {
    const m = new Uint8Array(this.w * this.h);
    for (let y = 0; y < this.h; y++) {
      const yy = this.ramka.minY + (y + 0.5) * this.pole;
      const xs: number[] = [];
      for (const r of o)
        for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
          const a = r[i] as Punkt;
          const b = r[j] as Punkt;
          if (a.y > yy !== b.y > yy) xs.push(((b.x - a.x) * (yy - a.y)) / (b.y - a.y) + a.x);
        }
      xs.sort((p, q) => p - q);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const od = Math.max(0, Math.ceil(((xs[k] as number) - this.ramka.minX) / this.pole - 0.5));
        const doo = Math.min(this.w - 1, Math.floor(((xs[k + 1] as number) - this.ramka.minX) / this.pole - 0.5));
        for (let x = od; x <= doo; x++) m[y * this.w + x] = 1;
      }
    }
    return m;
  }

  /** Suma prefiksowa: pozwala w stałym czasie sprawdzić, czy cały prostokąt pól jest wolny. */
  prefiks(m: Uint8Array): Int32Array {
    const W = this.w + 1;
    const s = new Int32Array(W * (this.h + 1));
    for (let y = 0; y < this.h; y++) {
      let wiersz = 0;
      for (let x = 0; x < this.w; x++) {
        wiersz += m[y * this.w + x] as number;
        s[(y + 1) * W + x + 1] = (s[y * W + x + 1] as number) + wiersz;
      }
    }
    return s;
  }

  pelny(s: Int32Array, x: number, y: number, dx: number, dy: number): boolean {
    if (x < 0 || y < 0 || x + dx > this.w || y + dy > this.h) return false;
    const W = this.w + 1;
    const suma =
      (s[(y + dy) * W + x + dx] as number) -
      (s[y * W + x + dx] as number) -
      (s[(y + dy) * W + x] as number) +
      (s[y * W + x] as number);
    return suma === dx * dy;
  }

  prostokat(x: number, y: number, dx: number, dy: number): Pierscien {
    const { minX, minY } = this.ramka;
    const p = this.pole;
    return prostokat(minX + x * p, minY + y * p, minX + (x + dx) * p, minY + (y + dy) * p);
  }

  /** Odległość drogowa od zbioru startowego po polach przejezdnych (Dijkstra, 8 kierunków). */
  odleglosci(start: Iterable<number>, przejezdne: Uint8Array): { d: Float64Array; skad: Int32Array } {
    const n = this.w * this.h;
    const d = new Float64Array(n).fill(Infinity);
    const skad = new Int32Array(n).fill(-1);
    // Kolejka kubełkowa po 0,5 pola: krawędzie mają długość 1 albo √2.
    const kubelki: number[][] = [];
    const wloz = (i: number, v: number) => {
      const k = Math.floor(v * 2);
      let q = kubelki[k];
      if (!q) {
        q = [];
        kubelki[k] = q;
      }
      q.push(i);
    };
    for (const i of start) {
      d[i] = 0;
      wloz(i, 0);
    }
    for (let k = 0; k < kubelki.length; k++) {
      const q = kubelki[k];
      if (!q) continue;
      for (let a = 0; a < q.length; a++) {
        const i = q[a] as number;
        const di = d[i] as number;
        if (Math.floor(di * 2) < k) continue;
        const x = i % this.w;
        const y = (i - x) / this.w;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx;
            const ny = y + dy;
            if (nx < 0 || ny < 0 || nx >= this.w || ny >= this.h) continue;
            const j = ny * this.w + nx;
            if (!przejezdne[j]) continue;
            const v = di + (dx && dy ? Math.SQRT2 : 1);
            if (v < (d[j] as number) - 1e-9) {
              d[j] = v;
              skad[j] = i;
              wloz(j, v);
            }
          }
      }
    }
    return { d, skad };
  }

  /** Pola, do których da się dojść od zbioru startowego (samo „czy”, bez odległości, więc szybciej). */
  osiagalne(start: Iterable<number>, przejezdne: Uint8Array): Uint8Array {
    const n = this.w * this.h;
    const m = new Uint8Array(n);
    const kolejka = new Int32Array(n);
    let koniec = 0;
    for (const i of start)
      if (!m[i]) {
        m[i] = 1;
        kolejka[koniec++] = i;
      }
    for (let a = 0; a < koniec; a++) {
      const i = kolejka[a] as number;
      const x = i % this.w;
      const lewo = x > 0;
      const prawo = x < this.w - 1;
      for (let d = -this.w; d <= this.w; d += this.w) {
        const s = i + d;
        if (s < 0 || s >= n) continue;
        for (let e = lewo ? -1 : 0; e <= (prawo ? 1 : 0); e++) {
          const j = s + e;
          if (m[j] || !przejezdne[j]) continue;
          m[j] = 1;
          kolejka[koniec++] = j;
        }
      }
    }
    return m;
  }

  /** Zakres pól, których środki leżą w prostokącie [x0, x1) × [y0, y1). */
  zakres(r: Prostokat): [number, number, number, number] {
    const f = (v: number, min: number) => Math.ceil((v - min) / this.pole - 0.5 - 1e-9);
    const g = (v: number, min: number) => Math.floor((v - min) / this.pole - 0.5 + 1e-9) + 1;
    return [
      Math.max(0, f(r.minX, this.ramka.minX)),
      Math.max(0, f(r.minY, this.ramka.minY)),
      Math.min(this.w, g(r.maxX, this.ramka.minX)),
      Math.min(this.h, g(r.maxY, this.ramka.minY)),
    ];
  }

  /** Ścieżka od pola `cel` do zbioru startowego, wygładzona „po linii wzroku”. */
  sciezka(cel: number, skad: Int32Array, przejezdne: Uint8Array): Punkt[] {
    const pola = [cel];
    for (let i = cel; (skad[i] as number) >= 0; ) {
      i = skad[i] as number;
      pola.push(i);
      if (pola.length > this.w * this.h) break;
    }
    const wynik = [this.srodek(pola[0] as number)];
    let i = 0;
    while (i < pola.length - 1) {
      let j = Math.min(pola.length - 1, i + 80);
      while (j > i + 1 && !this.widac(pola[i] as number, pola[j] as number, przejezdne)) j--;
      wynik.push(this.srodek(pola[j] as number));
      i = j;
    }
    return wynik;
  }

  private widac(a: number, b: number, m: Uint8Array): boolean {
    const p = this.srodek(a);
    const q = this.srodek(b);
    const n = Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / (this.pole * 0.5));
    for (let k = 1; k < n; k++)
      if (!m[this.indeks({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n })]) return false;
    return true;
  }
}
