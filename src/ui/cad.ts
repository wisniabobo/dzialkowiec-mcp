import type { ElementCad, RysunekCad } from '../cad/rysunek.js';
import type { XY } from '../render/scena.js';

/** Podgląd rysunku CAD w przeglądarce: warstwy, przesuwanie, zbliżenie i mierzenie. Nic nie wysyła na zewnątrz. */
const NS = 'http://www.w3.org/2000/svg';
/** Kolory AutoCAD na ciemnym tle; niebieski rozjaśniony, bo czysty jest na nim nieczytelny. */
const ACI: Record<number, string> = {
  1: '#ff5a5a',
  2: '#ffe14d',
  3: '#5fd35f',
  4: '#4fd8e0',
  5: '#6f9bff',
  6: '#e78bff',
  7: '#f2f5f7',
  8: '#8b949b',
  9: '#c3cad0',
  30: '#ffa24d',
  33: '#c98a5c',
  40: '#ffcf66',
  250: '#5c646b',
  251: '#757e86',
  252: '#8b949b',
  253: '#a3abb2',
  254: '#c3cad0',
  255: '#f2f5f7',
};
export const kolorAci = (n: number): string => {
  const jest = ACI[n];
  if (jest) return jest;
  if (n < 10 || n > 249) return '#f2f5f7';
  // Paleta ACI: dziesiątki to barwa co 15°, cyfra jedności to jasność i nasycenie.
  const barwa = (Math.floor(n / 10) - 1) * 15;
  return `hsl(${barwa} ${n % 2 ? 55 : 90}% ${Math.max(45, 68 - (n % 10) * 4)}%)`;
};
const pl = (v: number, m = 2) => v.toLocaleString('pl-PL', { minimumFractionDigits: m, maximumFractionDigits: m });
const nowy = <K extends keyof SVGElementTagNameMap>(tag: K, a: Record<string, string | number> = {}) => {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v));
  return e;
};

interface Kadr {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class PodgladCad {
  readonly svg = nowy('svg', { class: 'cad', role: 'img', 'aria-label': 'Rysunek techniczny koncepcji' });
  private g = new Map<string, SVGGElement>();
  private pomiar = nowy('g', { class: 'pomiar' });
  private kadr: Kadr = { x: 0, y: 0, w: 1, h: 1 };
  private calosc: Kadr = { x: 0, y: 0, w: 1, h: 1 };
  private zero: XY = [0, 0];
  private wierzcholki: XY[] = [];
  private punkty: XY[] = [];
  private mierzenie = false;
  private obserwator: ResizeObserver;
  /** Wywoływane po każdym pomiarze albo ruchu kursora: tekst do paska stanu. */
  stan: (t: string) => void = () => {};

  constructor(
    private el: HTMLElement,
    readonly rysunek: RysunekCad,
  ) {
    el.append(this.svg);
    this.narysuj();
    this.obsluga();
    this.obserwator = new ResizeObserver(() => this.dopasuj());
    this.obserwator.observe(el);
    this.dopasuj();
  }

  private narysuj(): void {
    const wazne = this.rysunek.elementy.filter((e) => /DZIALK|BUDYN|GRANIC/i.test(e.w));
    const punkty = (e: ElementCad): XY[] => (e.t === 'linia' || e.t === 'sciana' ? e.p : [e.p]);
    const kadrowane = (wazne.length ? wazne : this.rysunek.elementy).flatMap(punkty);
    const zakres = (i: 0 | 1) =>
      kadrowane.reduce<XY>(([a, b], p) => [Math.min(a, p[i]), Math.max(b, p[i])], [Infinity, -Infinity]);
    const [x0, x1] = zakres(0);
    const [y0, y1] = zakres(1);
    // Współrzędne geodezyjne mają siedem cyfr, a grafika liczy na pojedynczej precyzji, więc przesuwamy zero.
    this.zero = [(x0 + x1) / 2, (y0 + y1) / 2];
    const m = Math.max(x1 - x0, y1 - y0, 1) * 0.1;
    this.calosc = { x: -(x1 - x0) / 2 - m, y: -(y1 - y0) / 2 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m };
    const T = ([x, y]: XY): XY => [x - this.zero[0], this.zero[1] - y];
    const f = (v: number) => v.toFixed(3);
    for (const w of this.rysunek.warstwy) {
      const g = nowy('g', { stroke: kolorAci(w.kolor), fill: 'none', 'stroke-linejoin': 'round' });
      if (w.ukryta) g.style.display = 'none';
      this.g.set(w.nazwa, g);
      this.svg.append(g);
    }
    const sciezki = new Map<SVGGElement, { zwykla: string; kreska: string }>();
    for (const e of this.rysunek.elementy) {
      const g = this.g.get(e.w);
      if (!g) continue;
      if (e.t === 'linia' || e.t === 'sciana') {
        const s = sciezki.get(g) ?? { zwykla: '', kreska: '' };
        const [kreska, zamknieta] = e.t === 'linia' ? [e.kreska, e.zamknieta] : [false, true];
        s[kreska ? 'kreska' : 'zwykla'] += `M${e.p.map((p) => T(p).map(f).join(' ')).join('L')}${zamknieta ? 'Z' : ''}`;
        sciezki.set(g, s);
        this.wierzcholki.push(...e.p);
      } else if (e.t === 'kolo') {
        const [cx, cy] = T(e.p);
        g.append(nowy('circle', { cx: f(cx), cy: f(cy), r: f(e.r), 'vector-effect': 'non-scaling-stroke' }));
        this.wierzcholki.push(e.p);
      } else {
        const [x, y] = T(e.p);
        const t = nowy('text', {
          x: f(x),
          y: f(y),
          'font-size': f(e.h * 1.35),
          fill: kolorAci(this.rysunek.warstwy.find((w) => w.nazwa === e.w)?.kolor ?? 7),
          stroke: 'none',
        });
        if (e.kat) t.setAttribute('transform', `rotate(${f(-e.kat)} ${f(x)} ${f(y)})`);
        t.textContent = e.s;
        g.append(t);
      }
    }
    for (const [g, s] of sciezki) {
      if (s.zwykla) g.prepend(nowy('path', { d: s.zwykla, 'vector-effect': 'non-scaling-stroke' }));
      if (s.kreska)
        g.prepend(nowy('path', { d: s.kreska, 'vector-effect': 'non-scaling-stroke', 'stroke-dasharray': '7 4' }));
    }
    this.svg.append(this.pomiar);
  }

  /** Cały rysunek w oknie. */
  dopasuj(): void {
    const { clientWidth: w, clientHeight: h } = this.svg;
    if (!w || !h) return;
    // Dół okna zajmują przyciski, więc rysunek dostaje tam trochę zapasu.
    const pasek = Math.min(56, h * 0.15);
    const k = Math.max(this.calosc.w / w, this.calosc.h / (h - pasek));
    const [kw, kh] = [k * w, k * h];
    this.ustaw({
      x: this.calosc.x + (this.calosc.w - kw) / 2,
      y: this.calosc.y + (this.calosc.h - (kh - k * pasek)) / 2,
      w: kw,
      h: kh,
    });
  }
  private ustaw(k: Kadr): void {
    this.kadr = k;
    this.svg.setAttribute('viewBox', `${k.x} ${k.y} ${k.w} ${k.h}`);
    this.rysujPomiar();
  }
  /** Zbliżenie `k` razy względem punktu na ekranie albo środka okna. */
  zbliz(k: number, wokol?: { x: number; y: number }): void {
    const r = this.svg.getBoundingClientRect();
    const u = wokol ? (wokol.x - r.left) / r.width : 0.5;
    const v = wokol ? (wokol.y - r.top) / r.height : 0.5;
    const w = Math.min(this.calosc.w * 12, Math.max(this.calosc.w / 400, this.kadr.w * k));
    const s = w / this.kadr.w;
    const h = this.kadr.h * s;
    this.ustaw({ x: this.kadr.x + u * (this.kadr.w - w), y: this.kadr.y + v * (this.kadr.h - h), w, h });
  }
  pokaz(warstwa: string, widoczna: boolean): void {
    const g = this.g.get(warstwa);
    if (g) g.style.display = widoczna ? '' : 'none';
  }
  widoczna = (warstwa: string): boolean => this.g.get(warstwa)?.style.display !== 'none';
  zmierz(wlacz: boolean): void {
    this.mierzenie = wlacz;
    this.punkty = [];
    this.svg.classList.toggle('mierzy', wlacz);
    this.rysujPomiar();
    this.stan(wlacz ? 'Kliknij kolejne punkty. Podwójne kliknięcie kończy.' : '');
  }

  private naRysunku(e: { clientX: number; clientY: number }): XY {
    const r = this.svg.getBoundingClientRect();
    const x = this.kadr.x + ((e.clientX - r.left) / r.width) * this.kadr.w;
    const y = this.kadr.y + ((e.clientY - r.top) / r.height) * this.kadr.h;
    return [x + this.zero[0], this.zero[1] - y];
  }
  /** Najbliższy narożnik w promieniu 12 pikseli, żeby pomiar był dokładny, a nie „na oko”. */
  private przyciagnij(p: XY): XY {
    const zasieg = (12 / this.svg.clientWidth) * this.kadr.w;
    let naj = p;
    let m = zasieg;
    for (const w of this.wierzcholki) {
      const d = Math.hypot(w[0] - p[0], w[1] - p[1]);
      if (d < m) {
        m = d;
        naj = w;
      }
    }
    return naj;
  }

  private obsluga(): void {
    const palce = new Map<number, { x: number; y: number }>();
    let start: { x: number; y: number; kadr: Kadr } | null = null;
    let rozstaw = 0;
    let ruszono = false;
    this.svg.addEventListener('pointerdown', (e) => {
      this.svg.setPointerCapture(e.pointerId);
      palce.set(e.pointerId, { x: e.clientX, y: e.clientY });
      start = { x: e.clientX, y: e.clientY, kadr: { ...this.kadr } };
      ruszono = false;
      rozstaw = 0;
    });
    this.svg.addEventListener('pointermove', (e) => {
      if (palce.has(e.pointerId)) palce.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (palce.size === 2) {
        const [a, b] = [...palce.values()] as [{ x: number; y: number }, { x: number; y: number }];
        const d = Math.hypot(a.x - b.x, a.y - b.y);
        if (rozstaw) this.zbliz(rozstaw / d, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
        rozstaw = d;
        ruszono = true;
      } else if (palce.size === 1 && start) {
        const [dx, dy] = [e.clientX - start.x, e.clientY - start.y];
        if (Math.hypot(dx, dy) > 4) ruszono = true;
        if (ruszono) {
          const k = this.kadr.w / this.svg.clientWidth;
          this.ustaw({ ...this.kadr, x: start.kadr.x - dx * k, y: start.kadr.y - dy * k });
        }
      } else if (this.mierzenie && this.punkty.length) this.rysujPomiar(this.przyciagnij(this.naRysunku(e)));
    });
    const koniec = (e: PointerEvent) => {
      palce.delete(e.pointerId);
      if (!ruszono && this.mierzenie && e.type === 'pointerup') {
        this.punkty.push(this.przyciagnij(this.naRysunku(e)));
        this.rysujPomiar();
      }
      start = null;
    };
    this.svg.addEventListener('pointerup', koniec);
    this.svg.addEventListener('pointercancel', koniec);
    this.svg.addEventListener('dblclick', () => {
      if (!this.mierzenie) return;
      // Podwójne kliknięcie dołożyło ten sam punkt dwa razy.
      this.punkty.pop();
      this.rysujPomiar();
      const t = this.opisPomiaru(true);
      this.mierzenie = false;
      this.svg.classList.remove('mierzy');
      this.stan(t);
    });
  }

  private opisPomiaru(koniec = false): string {
    const p = this.punkty;
    if (p.length < 2) return '';
    let dl = 0;
    for (let i = 1; i < p.length; i++)
      dl += Math.hypot((p[i] as XY)[0] - (p[i - 1] as XY)[0], (p[i] as XY)[1] - (p[i - 1] as XY)[1]);
    const pole =
      Math.abs(
        p.reduce((s, [x, y], i) => {
          const [a, b] = p[(i + 1) % p.length] as XY;
          return s + (x - this.zero[0]) * (b - this.zero[1]) - (a - this.zero[0]) * (y - this.zero[1]);
        }, 0),
      ) / 2;
    return `Długość ${pl(dl)} m${p.length > 2 ? `, pole ${pl(pole, 1)} m²` : ''}${koniec ? '' : '. Podwójne kliknięcie kończy.'}`;
  }
  private rysujPomiar(kursor?: XY): void {
    const p = kursor ? [...this.punkty, kursor] : this.punkty;
    this.pomiar.replaceChildren();
    if (!p.length) return;
    const T = ([x, y]: XY): XY => [x - this.zero[0], this.zero[1] - y];
    const r = (3.5 / this.svg.clientWidth) * this.kadr.w;
    this.pomiar.append(
      nowy('path', { d: `M${p.map((q) => T(q).join(' ')).join('L')}`, 'vector-effect': 'non-scaling-stroke' }),
    );
    for (const q of p) {
      const [cx, cy] = T(q);
      this.pomiar.append(nowy('circle', { cx, cy, r }));
    }
    for (let i = 1; i < p.length; i++) {
      const [a, b] = [T(p[i - 1] as XY), T(p[i] as XY)];
      const t = nowy('text', { x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 - r * 1.5, 'font-size': r * 4.2 });
      t.textContent = `${pl(Math.hypot(b[0] - a[0], b[1] - a[1]))} m`;
      this.pomiar.append(t);
    }
    if (!kursor && this.punkty.length > 1) this.stan(this.opisPomiaru());
  }

  usun(): void {
    this.obserwator.disconnect();
    this.svg.remove();
    this.el.replaceChildren();
  }
}

const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export interface OpcjePanelu {
  /** Bez tej funkcji panel nie ma przycisku „Pobierz DXF”. */
  pobierz?: (stan: HTMLOutputElement) => void;
  /** Kiedy kółko myszy ma przybliżać rysunek, a nie przewijać stronę. */
  kolko?: (e: WheelEvent) => boolean;
}

/** Podgląd z przyciskami i listą warstw: taki sam w rozmowie, w raporcie i na stronie. */
export function panelCad(el: HTMLElement, r: RysunekCad, o: OpcjePanelu = {}): PodgladCad {
  const uzyte = r.warstwy.filter((w) => r.elementy.some((e) => e.w === w.nazwa));
  el.innerHTML = `<div class="cad-pole"></div>
<div class="cad-pasek"><button class="przycisk" data-cad="mierz" aria-pressed="false">Zmierz</button><button class="przycisk" data-cad="plus" aria-label="Przybliż">+</button><button class="przycisk" data-cad="minus" aria-label="Oddal">−</button><button class="przycisk" data-cad="calosc">Całość</button>${o.pobierz ? '<button class="przycisk" data-cad="pobierz">Pobierz DXF</button>' : ''}<output></output></div>
<details class="cad-warstwy"><summary>Warstwy</summary>${uzyte
    .map(
      (w) =>
        `<label><input type="checkbox" value="${esc(w.nazwa)}"${w.ukryta ? '' : ' checked'}><i style="background:${kolorAci(w.kolor)}"></i>${esc(w.opis ?? w.nazwa)}</label>`,
    )
    .join('')}</details>`;
  const p = new PodgladCad(el.querySelector('.cad-pole') as HTMLElement, { ...r, warstwy: uzyte });
  const stan = el.querySelector('output') as HTMLOutputElement;
  p.stan = (t) => {
    stan.textContent = t;
  };
  for (const i of el.querySelectorAll<HTMLInputElement>('.cad-warstwy input'))
    i.onchange = () => p.pokaz(i.value, i.checked);
  p.svg.addEventListener(
    'wheel',
    (e) => {
      if (o.kolko && !o.kolko(e)) return;
      e.preventDefault();
      p.zbliz(Math.exp(e.deltaY * 0.0022), { x: e.clientX, y: e.clientY });
    },
    { passive: false },
  );
  for (const b of el.querySelectorAll<HTMLButtonElement>('[data-cad]'))
    b.onclick = () => {
      const co = b.dataset.cad;
      if (co === 'plus') p.zbliz(0.7);
      else if (co === 'minus') p.zbliz(1 / 0.7);
      else if (co === 'calosc') p.dopasuj();
      else if (co === 'pobierz') o.pobierz?.(stan);
      else {
        const w = b.getAttribute('aria-pressed') !== 'true';
        b.setAttribute('aria-pressed', String(w));
        p.zmierz(w);
      }
    };
  return p;
}
