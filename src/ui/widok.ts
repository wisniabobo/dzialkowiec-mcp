import { App } from '@modelcontextprotocol/ext-apps';
import {
  Color,
  DirectionalLight,
  type Group,
  HemisphereLight,
  Mesh,
  type MeshLambertMaterial,
  MOUSE,
  PCFShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Raycaster,
  Scene,
  ShadowMaterial,
  SRGBColorSpace,
  TOUCH,
  Vector3,
  WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { dxfKoncepcji } from '../cad/geodezja.js';
import { rysunekZeSceny } from '../cad/rysunek.js';
import type { Scena, ScenaWariantu } from '../render/scena.js';
import { type PodgladCad, panelCad } from './cad.js';
import { CIEMNA, JASNA, type ModelWariantu, modelWariantu, otoczenie, type Paleta, stojacy, zwolnij } from './model.js';

declare global {
  interface Window {
    /** Dane wpisane w plik na stałe (raport HTML, podgląd bez rozmowy). */
    __SCENA__?: Scena;
    /** Strona „Sprawdź działkę” sama podaje kolejne sceny przez `pokazScene`. */
    __OSADZONY__?: boolean;
    pokazScene?: (d: Scena) => void;
  }
}

const arkusz = document.getElementById('arkusz') as HTMLElement;
const pl = (v: number, m = 0) =>
  v.toLocaleString('pl-PL', { maximumFractionDigits: m, useGrouping: true, minimumFractionDigits: 0 });
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const RZYM = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
const rzymska = (n: number) => (n <= 10 ? (RZYM[n] as string) : `X${RZYM[n - 10] ?? n - 10}`);

/** Godzina zegarowa 21 marca (czas zimowy): południe słoneczne przesuwa długość geograficzna i równanie czasu (ok. 7 min). */
const zegar = (godzina: number, dlugosc: number) => {
  const min = Math.round(12 * 60 + (15 - dlugosc) * 4 + 7 + godzina * 60);
  return `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
};

let app: App | null = null;
let scena: Scena | null = null;
let zapytanie: Record<string, unknown> | null = null;
let widok: Widok | null = null;

class Widok {
  private r = new WebGLRenderer({ antialias: true });
  private s = new Scene();
  private kamera = new PerspectiveCamera(30, 1, 1, 4000);
  private ster: OrbitControls;
  private lampa = new DirectionalLight('#fffaf2', 2.6);
  private niebo = new HemisphereLight('#ffffff', '#c9d2d8', 1.55);
  private tlo: Group | null = null;
  private m: ModelWariantu | null = null;
  private ziemia: Mesh<PlaneGeometry, ShadowMaterial>;
  private podpisy: { el: HTMLElement; p: Vector3 }[] = [];
  private promien: number;
  private srodek: Vector3;
  private czeka = false;
  private promienWzroku = new Raycaster();
  private paleta: Paleta = JASNA;
  private obserwator: ResizeObserver;
  warstwy = { slonce: false, garaz: false, stoi: false };
  private prawdziwy: Group | null = null;
  godzina = 2.2;

  constructor(
    private el: HTMLElement,
    private roza: SVGElement,
    private d: Scena,
  ) {
    const p = d.obrys.flat();
    const [x0, x1] = [Math.min(...p.map((q) => q[0])), Math.max(...p.map((q) => q[0]))];
    const [y0, y1] = [Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[1]))];
    this.promien = Math.hypot(x1 - x0, y1 - y0) / 2;
    this.srodek = new Vector3((x0 + x1) / 2, 0, -(y0 + y1) / 2);

    this.r.outputColorSpace = SRGBColorSpace;
    this.r.shadowMap.enabled = true;
    this.r.shadowMap.type = PCFShadowMap;
    this.r.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
    el.prepend(this.r.domElement);
    this.r.domElement.setAttribute('role', 'img');
    this.r.domElement.setAttribute('aria-label', 'Model 3D koncepcji. Przeciągnij, żeby obrócić.');

    const R = this.promien + 45;
    this.lampa.castShadow = true;
    this.lampa.shadow.mapSize.set(2048, 2048);
    Object.assign(this.lampa.shadow.camera, { left: -R, right: R, top: R, bottom: -R, near: 1, far: R * 8 });
    this.lampa.shadow.bias = -0.0004;
    this.lampa.shadow.normalBias = 0.06;
    this.lampa.target.position.copy(this.srodek);
    // Poza działką widać tylko cień, więc tło ma dokładnie barwę papieru.
    this.ziemia = new Mesh(new PlaneGeometry(4000, 4000), new ShadowMaterial({ opacity: 0.16 }));
    this.ziemia.rotation.x = -Math.PI / 2;
    this.ziemia.position.y = -0.06;
    this.ziemia.receiveShadow = true;
    this.s.add(this.lampa, this.lampa.target, this.niebo, this.ziemia);

    this.ster = new OrbitControls(this.kamera, this.r.domElement);
    this.ster.target.copy(this.srodek);
    this.ster.maxPolarAngle = Math.PI * 0.485;
    this.ster.minDistance = this.promien * 0.6;
    this.ster.maxDistance = this.promien * 9;
    this.ster.mouseButtons = { LEFT: MOUSE.ROTATE, MIDDLE: MOUSE.DOLLY, RIGHT: MOUSE.PAN };
    this.ster.touches = { ONE: TOUCH.ROTATE, TWO: TOUCH.DOLLY_PAN };
    this.ster.enableZoom = false;
    this.ster.addEventListener('change', () => this.odswiez());
    // Zwykłe kółko ma przewijać rozmowę, a nie model. Zbliżenie: Ctrl/⌘ + kółko albo gest szczypania.
    this.r.domElement.addEventListener(
      'wheel',
      (e) => {
        if (!e.ctrlKey && !e.metaKey && !document.fullscreenElement && arkusz.dataset.tryb !== 'fullscreen') return;
        e.preventDefault();
        this.zbliz(Math.exp(e.deltaY * 0.0022));
      },
      { passive: false },
    );

    this.obserwator = new ResizeObserver(() => this.rozmiar());
    this.obserwator.observe(el);
    this.perspektywa();
    this.slonce(this.godzina);
  }

  stanKamery() {
    return { p: this.kamera.position.clone().sub(this.ster.target), t: this.ster.target.clone() };
  }
  ustawKamere(s: ReturnType<Widok['stanKamery']>) {
    this.ster.target.copy(s.t);
    this.kamera.position.copy(s.t).add(s.p);
    this.ster.update();
    this.odswiez();
  }

  zbliz(k: number) {
    const v = this.kamera.position.clone().sub(this.ster.target);
    const L = Math.min(this.ster.maxDistance, Math.max(this.ster.minDistance, v.length() * k));
    this.kamera.position.copy(this.ster.target).add(v.setLength(L));
    this.ster.update();
    this.odswiez();
  }

  /** Punkty, które mają być widoczne: narożniki działki i dachy najwyższego wariantu. */
  private punkty(): Vector3[] {
    const h = Math.max(...this.d.warianty.map((w) => w.wysokosc));
    const wysokie = [...(this.d.warianty[0]?.bryly ?? []), ...this.d.sasiedzi.filter((b) => b.w)];
    return [
      ...this.d.obrys.flat().map(([x, y]) => new Vector3(x, 0, -y)),
      ...wysokie.flatMap((b) => b.r.map(([x, y]) => new Vector3(x, h, -y))),
    ];
  }

  /** Ustawia kamerę w danym kierunku tak blisko, jak się da bez obcinania działki. */
  private kadruj(kierunek: Vector3) {
    const d = kierunek.clone().normalize();
    const prawo = new Vector3(0, 1, 0).cross(d).normalize();
    const gora = d.clone().cross(prawo);
    const p = this.punkty();
    // Zapas u góry na przyciski, u dołu na suwak słońca.
    const tv = Math.tan((this.kamera.fov * Math.PI) / 360) * 0.76;
    const th = Math.tan((this.kamera.fov * Math.PI) / 360) * this.kamera.aspect * 0.86;
    const cel = this.srodek.clone();
    let L = this.promien;
    for (let i = 0; i < 6; i++) {
      const w = p.map((q) => q.clone().sub(cel));
      L = Math.max(...w.map((q) => Math.max(Math.abs(q.dot(prawo)) / th, Math.abs(q.dot(gora)) / tv) + q.dot(d)));
      // Środek kadru według rzutu perspektywicznego, a nie środka działki.
      const rx = w.map((q) => q.dot(prawo) / (L - q.dot(d)));
      const ry = w.map((q) => q.dot(gora) / (L - q.dot(d)));
      const sx = ((Math.max(...rx) + Math.min(...rx)) / 2) * L;
      const sy = ((Math.max(...ry) + Math.min(...ry)) / 2) * L;
      const przod = new Vector3(-d.x, 0, -d.z);
      const poziom = przod.length();
      cel.addScaledVector(prawo, sx);
      if (poziom > 0.05) cel.addScaledVector(przod.normalize(), sy / Math.max(0.35, d.y));
      else cel.addScaledVector(gora, sy);
    }
    this.ster.maxDistance = L * 3;
    this.ster.target.copy(cel);
    this.kamera.position.copy(cel).addScaledVector(d, L);
    this.ster.update();
    this.odswiez();
  }

  /** Widok z ukosa w poprzek dłuższej osi działki, od strony oświetlonej wczesnym popołudniem (południowy zachód). */
  perspektywa() {
    const p = this.d.obrys.flat();
    let os = { dl: 0, x: 1, y: 0 };
    for (const a of p)
      for (const b of p) {
        const dl = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (dl > os.dl) os = { dl, x: (b[0] - a[0]) / dl, y: (b[1] - a[1]) / dl };
      }
    const poprzek = p.map(([x, y]) => -x * os.y + y * os.x);
    const wydluzona = os.dl > 1.45 * (Math.max(...poprzek) - Math.min(...poprzek));
    let az = -0.42;
    if (wydluzona) {
      const kuSloncu = os.y * -0.54 - os.x * -0.66 > 0;
      const [nx, ny] = kuSloncu ? [os.y, -os.x] : [-os.y, os.x];
      az = Math.atan2(nx, -ny) - 0.3;
    }
    const el = 0.6;
    this.kadruj(new Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)));
  }
  rzut() {
    this.kadruj(new Vector3(0, 1, 0.0005));
  }

  motyw(p: Paleta) {
    this.paleta = p;
    this.s.background = new Color(p.tlo);
    this.ziemia.material.opacity = p === CIEMNA ? 0.4 : 0.16;
    this.niebo.intensity = p === CIEMNA ? 1.35 : 1.55;
    if (this.tlo) {
      this.s.remove(this.tlo);
      zwolnij(this.tlo);
    }
    this.tlo = otoczenie(this.d, p);
    this.s.add(this.tlo);
    if (!this.d.stoi) return;
    if (this.prawdziwy) {
      this.s.remove(this.prawdziwy);
      zwolnij(this.prawdziwy);
    }
    this.prawdziwy = stojacy(this.d.stoi, p);
    this.prawdziwy.visible = this.warstwy.stoi;
    this.s.add(this.prawdziwy);
  }

  /** Powolny obrót na stronie z przykładami. Kończy go pierwszy ruch użytkownika. */
  obracaj() {
    let widoczny = true;
    let trwa = true;
    new IntersectionObserver(([e]) => {
      const byl = widoczny;
      widoczny = !!e?.isIntersecting;
      if (trwa && widoczny && !byl) requestAnimationFrame(krok);
    }).observe(this.el);
    let poprzednio = 0;
    const krok = (t: number) => {
      if (!trwa || !widoczny || !this.r.domElement.isConnected) return;
      const dt = Math.min(60, t - poprzednio);
      poprzednio = t;
      const v = this.kamera.position.clone().sub(this.ster.target);
      this.kamera.position.copy(this.ster.target).add(v.applyAxisAngle(new Vector3(0, 1, 0), dt * 0.00012));
      this.ster.update();
      this.odswiez();
      requestAnimationFrame(krok);
    };
    this.ster.addEventListener('start', () => {
      trwa = false;
    });
    requestAnimationFrame(krok);
  }

  wariant(w: ScenaWariantu) {
    if (this.m)
      for (const g of [this.m.grupa, this.m.garaz, this.m.slonce]) {
        this.s.remove(g);
        zwolnij(g);
      }
    this.m = modelWariantu(this.d, w, this.paleta);
    this.s.add(this.m.grupa, this.m.garaz, this.m.slonce);
    this.pokazWarstwy();
    for (const p of this.podpisy) p.el.remove();
    this.podpisy = [];
    const dodaj = (t: string, p: Vector3, klasa = '') => {
      const el = document.createElement('div');
      el.className = `podpis ${klasa}`;
      el.textContent = t;
      this.el.append(el);
      this.podpisy.push({ el, p });
    };
    for (const b of this.d.boki)
      if (b.m > this.promien * 0.22)
        dodaj(`${b.id} ${pl(b.m, 1)} m`, new Vector3(b.p[0] + b.n[0] * 3, 0.2, -(b.p[1] + b.n[1] * 3)));
    for (const b of w.bryly) {
      const srodek = (i: 0 | 1) => b.r.reduce((s, v) => s + v[i], 0) / b.r.length;
      const [x, y] = b.o ?? [srodek(0), srodek(1)];
      dodaj(b.d?.p ? `${rzymska(b.n - 1)}+p` : rzymska(b.n), new Vector3(x, b.h + 3, -y), 'kond');
    }
    for (const b of this.d.sasiedzi) {
      if (!b.w) continue;
      const srodek = (i: 0 | 1) => b.r.reduce((s, v) => s + v[i], 0) / b.r.length;
      dodaj(b.n ? `stoi, ${rzymska(b.n)}` : 'stoi', new Vector3(srodek(0), b.h + 3, -srodek(1)), 'kond');
    }
    this.odswiez();
  }

  pokazWarstwy() {
    if (!this.m) return;
    this.m.slonce.visible = this.warstwy.slonce;
    this.m.garaz.visible = this.warstwy.garaz;
    if (this.prawdziwy) this.prawdziwy.visible = this.warstwy.stoi;
    // Garaż leży pod ziemią, więc przy jego podglądzie teren robi się przezroczysty.
    const g = this.warstwy.garaz;
    this.ziemia.visible = !g;
    for (const grupa of [this.tlo, this.m.grupa])
      grupa?.traverse((x) => {
        if (!x.userData.grunt) return;
        const m = (x as Mesh).material as MeshLambertMaterial;
        m.transparent = g;
        m.opacity = g ? 0.28 : 1;
        m.depthWrite = !g;
        m.needsUpdate = true;
      });
    this.odswiez();
  }

  slonce(godzina: number) {
    this.godzina = godzina;
    const fi = (this.d.szerokosc * Math.PI) / 180;
    const H = (godzina * 15 * Math.PI) / 180;
    const [e, n, g] = [-Math.sin(H), -Math.sin(fi) * Math.cos(H), Math.cos(fi) * Math.cos(H)];
    const [c, s] = [Math.cos(this.d.zbieznosc), Math.sin(this.d.zbieznosc)];
    const v = new Vector3(e * c - n * s, g, -(e * s + n * c));
    this.lampa.position.copy(this.srodek).add(v.multiplyScalar((this.promien + 45) * 3));
    this.lampa.intensity = 1.2 + 2.2 * Math.max(0, g);
    this.odswiez();
  }

  private rozmiar() {
    const { clientWidth: w, clientHeight: h } = this.el;
    if (!w || !h) return;
    const pierwszy = this.kamera.aspect === 1;
    this.r.setSize(w, h, false);
    this.kamera.aspect = w / h;
    this.kamera.updateProjectionMatrix();
    if (pierwszy) this.perspektywa();
    this.odswiez();
  }

  /** Rysujemy tylko wtedy, gdy coś się zmieniło: widżet nie obciąża komputera w tle. */
  odswiez() {
    if (this.czeka) return;
    this.czeka = true;
    requestAnimationFrame(() => {
      this.czeka = false;
      this.r.render(this.s, this.kamera);
      const { clientWidth: w, clientHeight: h } = this.el;
      for (const { el, p } of this.podpisy) {
        const q = p.clone().project(this.kamera);
        const kierunek = p.clone().sub(this.kamera.position);
        this.promienWzroku.set(this.kamera.position, kierunek.clone().normalize());
        this.promienWzroku.far = kierunek.length() - 0.5;
        const widac =
          q.z < 1 &&
          Math.abs(q.x) < 0.98 &&
          Math.abs(q.y) < 0.96 &&
          !this.promienWzroku.intersectObjects(this.m?.zaslony ?? [], false).length;
        el.style.visibility = widac ? 'visible' : 'hidden';
        el.style.transform = `translate(${((q.x + 1) / 2) * w}px, ${((1 - q.y) / 2) * h}px) translate(-50%, -50%)`;
      }
      const v = this.kamera.position.clone().sub(this.ster.target);
      this.roza.style.transform = `rotate(${(Math.atan2(v.x, v.z) * 180) / Math.PI}deg)`;
    });
  }

  usun() {
    this.obserwator.disconnect();
    this.ster.dispose();
    zwolnij(this.s);
    this.r.dispose();
    this.r.domElement.remove();
  }
}

const ciemny = () => document.documentElement.dataset.motyw === 'ciemny';
function ustawMotyw(t?: string) {
  const c = t ? t === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.motyw = c ? 'ciemny' : 'jasny';
}

let wybrany = 0;

function pokaz(d: Scena, zachowaj = false) {
  // Po zmianie limitu zostaje ten sam wariant, kąt patrzenia i włączone warstwy.
  const bylo =
    zachowaj && scena && widok && scena.tytul === d.tytul
      ? { kamera: widok.stanKamery(), id: scena.warianty[wybrany]?.id, warstwy: { ...widok.warstwy } }
      : null;
  scena = d;
  wybrany = 0;
  widok?.usun();
  widok = null;
  rysunekCad?.usun();
  rysunekCad = null;
  arkusz.removeAttribute('aria-busy');
  const w = d.warianty[0];
  if (!w) {
    arkusz.innerHTML = `<header class="glowka"><h1>${esc(d.tytul)}</h1><span>${esc(d.miejsce)}</span></header><p class="stan">Na tej działce nie mieści się żaden budynek przy podanych limitach.<br>${esc(d.uwagi.join(' '))}</p><footer class="stopka"><strong>${esc(d.zastrzezenie)}</strong></footer>`;
    return;
  }
  // Poza rozmową (raport, strona z przykładami) pełny ekran daje sama przeglądarka.
  const pelnyEkran = app
    ? app.getHostContext()?.availableDisplayModes?.includes('fullscreen')
    : document.fullscreenEnabled;
  arkusz.innerHTML = `
<header class="glowka"><h1>${esc(d.tytul)}</h1><span>${esc(d.miejsce)}, ${pl(d.powierzchnia)} m²</span>${pelnyEkran ? '<button class="przycisk" id="ekran">Pełny ekran</button>' : ''}</header>
<div class="warianty" role="tablist" aria-label="Warianty zabudowy">${d.warianty
    .map(
      (v, i) =>
        `<button role="tab" data-i="${i}" aria-selected="${i === 0}"><small>${esc(v.nazwa)}</small><strong>${pl(v.uzytkowa)} m²</strong> ${v.skrot === 'PUM' ? 'PUM' : ''}</button>`,
    )
    .join('')}</div>
<div class="scena" id="scena">
  <div class="narzedzia">
    <button class="przycisk" data-widok="3d" aria-pressed="true">3D</button><button class="przycisk" data-widok="rzut" aria-pressed="false">Z góry</button><button class="przycisk" data-widok="cad" aria-pressed="false">Rysunek CAD</button>
    <button class="przycisk" data-warstwa="slonce" aria-pressed="false">Słońce w oknach</button><button class="przycisk" data-warstwa="garaz" aria-pressed="false" hidden>Garaż</button>${d.stoi ? `<button class="przycisk" data-warstwa="stoi" aria-pressed="false">${d.analiza === 'przyklad' ? 'Co naprawdę stoi' : 'Co stoi dziś'}</button>` : ''}
  </div>
  <div class="plansza" id="plansza" hidden></div>
  <svg class="roza" viewBox="0 0 34 44" aria-label="Kierunek północy"><g id="roza" style="transform-origin:17px 20px"><path d="M17 3l6 26-6-4-6 4z"/></g><text x="17" y="43">N</text></svg>
  <div class="dzien"><output id="godzina"></output><input type="range" id="slonce" min="-5" max="5" step="0.1" value="2.2" aria-label="Godzina w dniu równonocy"></div>
</div>
<div class="bok"><dl class="tabelka" id="tabelka"></dl><div class="opis" id="opis"></div>${limity(d)}</div>
<footer class="stopka"><strong>${esc(d.zastrzezenie)}</strong> ${esc(d.dokladnosc)} Przepisy: Dz.U. 2026 poz. 1579. Dane: GUGiK, © współtwórcy OpenStreetMap.</footer>`;

  const el = document.getElementById('scena') as HTMLElement;
  try {
    widok = new Widok(el, document.getElementById('roza') as unknown as SVGElement, d);
    widok.motyw(ciemny() ? CIEMNA : JASNA);
  } catch {
    el.innerHTML = '<p class="stan">Ta przeglądarka nie obsługuje grafiki 3D. Liczby poniżej są kompletne.</p>';
  }
  wariant(0);
  godzina(2.2);

  arkusz.querySelectorAll<HTMLButtonElement>('[role=tab]').forEach((b) => {
    b.onclick = () => wariant(Number(b.dataset.i));
    b.onkeydown = (e) => {
      const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!k) return;
      const n = (wybrany + k + d.warianty.length) % d.warianty.length;
      wariant(n);
      arkusz.querySelector<HTMLElement>(`[role=tab][data-i="${n}"]`)?.focus();
    };
  });
  arkusz.querySelectorAll<HTMLButtonElement>('[data-widok]').forEach((b) => {
    b.onclick = () => {
      const cad = b.dataset.widok === 'cad';
      pokazCad(cad);
      if (b.dataset.widok === 'rzut') widok?.rzut();
      else if (!cad) widok?.perspektywa();
      arkusz.querySelectorAll('[data-widok]').forEach((x) => {
        x.setAttribute('aria-pressed', String(x === b));
      });
    };
  });
  arkusz.querySelectorAll<HTMLButtonElement>('[data-warstwa]').forEach((b) => {
    b.onclick = () => {
      if (!widok) return;
      const k = b.dataset.warstwa as keyof Widok['warstwy'];
      widok.warstwy[k] = !widok.warstwy[k];
      b.setAttribute('aria-pressed', String(widok.warstwy[k]));
      widok.pokazWarstwy();
    };
  });
  const s = document.getElementById('slonce') as HTMLInputElement;
  s.oninput = () => godzina(Number(s.value));
  const ekran = document.getElementById('ekran');
  if (ekran)
    ekran.onclick = () => {
      if (app) void app.requestDisplayMode({ mode: 'fullscreen' });
      else if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen();
    };
  if (bylo && widok) {
    const i = d.warianty.findIndex((v) => v.id === bylo.id);
    if (i > 0) wariant(i);
    widok.ustawKamere(bylo.kamera);
    for (const k of ['slonce', 'garaz', 'stoi'] as const) {
      const g = arkusz.querySelector<HTMLButtonElement>(`[data-warstwa="${k}"]`);
      if (bylo.warstwy[k] && g && !g.hidden) g.click();
    }
  }
  const spokojnie = matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (location.hash === '#obrot' && !spokojnie) widok?.obracaj();
  obslugaLimitow();
}

let rysunekCad: PodgladCad | null = null;

/** Rysunek techniczny zamiast modelu 3D: te same dane co w pliku DXF, z warstwami i pomiarem. */
function pokazCad(wlacz: boolean) {
  const plansza = document.getElementById('plansza') as HTMLElement;
  const el = document.getElementById('scena') as HTMLElement;
  rysunekCad?.usun();
  rysunekCad = null;
  plansza.hidden = !wlacz;
  el.classList.toggle('cad-widoczny', wlacz);
  // Rysunek ma zawsze północ u góry, a róża w widoku 3D obraca się z kamerą.
  const roza = document.getElementById('roza');
  if (roza && wlacz) roza.style.transform = 'none';
  if (!wlacz || !scena) return;
  rysunekCad = panelCad(plansza, rysunekZeSceny(scena, wybrany), {
    pobierz: (stan) => void pobierzDxf(stan),
    kolko: (e) => e.ctrlKey || e.metaKey || !!document.fullscreenElement || arkusz.dataset.tryb === 'fullscreen',
  });
}

/** DXF powstaje na miejscu z danych widoku. Aplikacja z rozmową zapisuje go sama, przeglądarka jako zwykłe pobranie. */
async function pobierzDxf(stan: HTMLOutputElement) {
  if (!scena) return;
  const dane = dxfKoncepcji(scena, wybrany);
  const nazwa = `koncepcja_${scena.analiza}_${scena.warianty[wybrany]?.id ?? ''}.dxf`;
  try {
    if (app?.getHostCapabilities()?.downloadFile) {
      const blob = btoa(dane.reduce((s, b) => s + String.fromCharCode(b), ''));
      const w = await app.downloadFile({
        contents: [{ type: 'resource', resource: { uri: `file:///${nazwa}`, mimeType: 'image/vnd.dxf', blob } }],
      });
      stan.textContent = w.isError ? 'Aplikacja odmówiła zapisu pliku.' : `Zapisano ${nazwa}`;
      return;
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([dane as Uint8Array<ArrayBuffer>], { type: 'image/vnd.dxf' }));
    a.download = nazwa;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    stan.textContent = app
      ? 'Jeśli plik się nie zapisał, poproś w rozmowie o raport: DXF jest w komplecie.'
      : `Pobieram ${nazwa}`;
  } catch {
    stan.textContent = 'Nie udało się zapisać. Poproś w rozmowie o raport: DXF jest w komplecie.';
  }
}

function godzina(h: number) {
  widok?.slonce(h);
  const o = document.getElementById('godzina');
  if (o && scena) o.textContent = `Cień 21 marca, ok. ${zegar(h, scena.dlugosc)}`;
}

function wariant(i: number) {
  const w = scena?.warianty[i];
  if (!w || !scena) return;
  wybrany = i;
  arkusz.querySelectorAll('[role=tab]').forEach((b, k) => {
    b.setAttribute('aria-selected', String(k === i));
    (b as HTMLElement).tabIndex = k === i ? 0 : -1;
  });
  widok?.wariant(w);
  if (rysunekCad) pokazCad(true);
  const g = arkusz.querySelector<HTMLElement>('[data-warstwa=garaz]');
  if (g) g.hidden = !w.garaz;
  const limit = (n: string) => scena?.parametry.find((p) => p.nazwa.startsWith(n))?.tekst.replace(/ \(.*\)/, '') ?? '';
  const m = w.miejsca;
  const dzisiaj: [string, string, string][] = [
    ['Mieszkania dziś', w.uzytkowa ? `ok. ${pl(w.uzytkowa)} m²` : 'brak danych', 'szacunek z obrysu i pięter'],
    ['Kondygnacje', w.kondygnacje ? pl(w.kondygnacje) : 'brak danych', `ok. ${pl(w.wysokosc)} m wys.`],
    ['Zabudowa', `${pl(w.zabudowa)}%`, limit('Powierzchnia zabudowy')],
    ['Intensywność', w.intensywnosc ? pl(w.intensywnosc, 2) : 'brak danych', limit('Intensywność')],
  ];
  const nowe: [string, string, string][] = [
    [
      w.skrot,
      `${pl(w.uzytkowa)} m²`,
      w.pum && w.uslugi ? `+ usługi ${pl(w.uslugi)} m²` : `z ${pl(w.calkowita)} m² całkowitej`,
    ],
    w.rodzaj === 'wielorodzinna'
      ? ['Mieszkania', `ok. ${pl(w.mieszkania)}`, `śr. ${limit('Średnie')}`]
      : w.mieszkania
        ? ['Domy', pl(w.mieszkania), '']
        : ['Budynki', pl(w.bryly.length), `zabudowa ${pl(w.zabudowa)}%`],
    [
      'Kondygnacje',
      pl(w.kondygnacje),
      `${pl(w.wysokosc, 1)} m wys.${w.bryly[0]?.d ? `, dach ${w.bryly[0].d.k}°` : ''}`,
    ],
    ['Miejsca postojowe', pl(m.podziemne || m.naziemne), m.podziemne ? `w garażu, ${m.poziomy} poz.` : 'na terenie'],
    ['Zieleń', `${pl(w.zielen)}%`, limit('Powierzchnia biologicznie')],
    ['Intensywność', pl(w.intensywnosc, 2), limit('Intensywność')],
  ];
  const pola = w.dzis ? dzisiaj : nowe;
  (document.getElementById('tabelka') as HTMLElement).innerHTML = pola
    .map(([a, b, c]) => `<div><dt>${esc(a)}</dt><dd>${esc(b)}</dd><dd>${esc(c)}</dd></div>`)
    .join('');
  const kolejnosc = { n: 0, u: 1, s: 2 };
  const k = [...w.kontrole].sort((a, b) => kolejnosc[a.status] - kolejnosc[b.status]);
  const li = (x: (typeof k)[0]) =>
    `<li class="${x.status}">${esc(x.nazwa)}<small>${esc(x.opis)}${x.podstawa === 'plan' || x.podstawa === 'założenie' ? '' : ` (${esc(x.podstawa)})`}</small></li>`;
  const problemy = k.filter((x) => x.status !== 's');
  const dobre = k.filter((x) => x.status === 's');
  const zastane = scena.zastane?.length
    ? `<section class="zastane"><h2>Co już tu stoi</h2>${scena.zastane.map((q) => `<p>${esc(q.charAt(0).toUpperCase() + q.slice(1))}${/[.!]$/.test(q) ? '' : '.'}</p>`).join('')}</section>`
    : '';
  if (w.dzis) {
    const nic = scena.warianty.every((q) => q.dzis);
    (document.getElementById('opis') as HTMLElement).innerHTML =
      `${zastane}${nic ? `<section><h2>Nowa zabudowa</h2><p>${esc(scena.uwagi.join(' '))}</p></section>` : ''}`;
    return;
  }
  (document.getElementById('opis') as HTMLElement).innerHTML = `${zastane}
<section><h2>Co nie pozwala zbudować więcej</h2><p>${esc(w.ogranicza.charAt(0).toUpperCase() + w.ogranicza.slice(1))}.</p>${
    scena.dzwignie.length
      ? `<h2>Co dałaby zmiana</h2><ul>${scena.dzwignie.map((q) => `<li class="plus"><span>${esc(q.zmiana)}</span><b>+${pl(q.pum)} m²</b></li>`).join('')}</ul>`
      : ''
  }</section>
${
  w.chwyty.length
    ? `<section class="chwyty"><h2>Skąd te dodatkowe metry</h2><ul>${w.chwyty.map((q) => `<li>${esc(q.co)}<small>${esc(q.podstawa)}. Haczyk: ${esc(q.haczyk)}.</small></li>`).join('')}</ul></section>`
    : ''
}
<section><h2>${problemy.length ? 'Do rozwiązania' : 'Bez uwag'}</h2>${problemy.length ? `<ul>${problemy.map(li).join('')}</ul>` : ''}<details><summary>Spełnione warunki: ${dobre.length}</summary><ul>${dobre.map(li).join('')}</ul></details></section>`;
}

const SUWAKI: [string, string, number, number, number, string][] = [
  ['intensywnosc', 'Intensywność', 0.2, 4, 0.1, ''],
  ['wysokosc', 'Wysokość', 6, 40, 1, ' m'],
  ['zielen_proc', 'Zieleń', 10, 70, 5, '%'],
  ['parking', 'Parking na mieszkanie', 0, 2.5, 0.1, ''],
];
const wartoscLimitu = (d: Scena, k: string): number | undefined => {
  const n =
    {
      intensywnosc: 'Intensywność',
      wysokosc: 'Wysokość',
      zielen_proc: 'Powierzchnia biologicznie',
      parking: 'Miejsca postojowe',
    }[k] ?? '';
  const t = d.parametry.find((p) => p.nazwa.startsWith(n))?.tekst.match(/\d+(?:,\d+)?/)?.[0];
  return t ? Number(t.replace(',', '.')) : undefined;
};

function limity(d: Scena): string {
  if (!app?.getHostCapabilities()?.serverTools || !zapytanie) return '';
  return `<details class="limity"><summary>Zmień limity i przelicz</summary><form id="limity">${SUWAKI.map(
    ([k, n, a, b, s, j]) => {
      const v =
        wartoscLimitu(d, k) ?? (k === 'intensywnosc' ? 1.2 : k === 'wysokosc' ? 13 : k === 'zielen_proc' ? 30 : 1.5);
      return `<label><span>${n}<b data-dla="${k}">${pl(v, 2)}${j}</b></span><input type="range" name="${k}" min="${a}" max="${b}" step="${s}" value="${v}" data-j="${j}"></label>`;
    },
  ).join('')}<button class="przycisk" type="submit">Przelicz</button></form></details>`;
}

function obslugaLimitow() {
  const f = document.getElementById('limity') as HTMLFormElement | null;
  if (!f) return;
  const zmienione = new Set<string>();
  f.oninput = (e) => {
    const i = e.target as HTMLInputElement;
    zmienione.add(i.name);
    const b = f.querySelector(`[data-dla="${i.name}"]`);
    if (b) b.textContent = `${pl(Number(i.value), 2)}${i.dataset.j ?? ''}`;
  };
  f.onsubmit = async (e) => {
    e.preventDefault();
    const guzik = f.querySelector('button') as HTMLButtonElement;
    guzik.disabled = true;
    guzik.textContent = 'Liczę…';
    const nowe: Record<string, unknown> = { ...zapytanie, rysunek: false };
    for (const k of zmienione) nowe[k] = Number((f.elements.namedItem(k) as HTMLInputElement).value);
    if (zmienione.has('parking')) delete nowe.parking_100m2;
    try {
      const w = await app?.callServerTool({ name: 'policz_chlonnosc', arguments: nowe });
      const s = (w?._meta as { scena?: Scena } | undefined)?.scena;
      const t = w?.content?.find((c) => c.type === 'text');
      if (!s) throw new Error(t && 'text' in t ? String(t.text) : 'brak danych');
      zapytanie = nowe;
      pokaz(s);
      if (t && 'text' in t)
        await app?.updateModelContext({
          content: [{ type: 'text', text: `Użytkownik zmienił limity w widoku 3D. Aktualny wynik:\n${t.text}` }],
        });
    } catch (x) {
      guzik.disabled = false;
      guzik.textContent = 'Przelicz';
      f.querySelector('.blad')?.remove();
      f.insertAdjacentHTML(
        'beforeend',
        `<p class="blad" role="alert">Nie udało się przeliczyć: ${esc((x as Error).message)}</p>`,
      );
    }
  };
}

async function polacz() {
  const a = new App({ name: 'Działkowiec: koncepcja 3D', version: '1.0.0' }, {}, { autoResize: true });
  let argumenty: Record<string, unknown> | undefined;
  a.ontoolinput = (p) => {
    argumenty = p.arguments;
  };
  a.ontoolresult = async (p) => {
    type M = { scena?: Scena; zapytanie?: Record<string, unknown> } | undefined;
    let m = p._meta as M;
    // Część aplikacji nie przekazuje `_meta` do widoku. Wtedy pytamy serwer jeszcze raz (wynik jest w pamięci).
    if (!m?.scena && argumenty?.dzialka && a.getHostCapabilities()?.serverTools)
      m = (await a.callServerTool({ name: 'policz_chlonnosc', arguments: argumenty }))._meta as M;
    if (m?.scena) {
      zapytanie = m.zapytanie ?? argumenty ?? null;
      pokaz(m.scena);
    } else {
      const t = p.content?.find((c) => c.type === 'text');
      arkusz.innerHTML = `<p class="stan">${esc(p.isError && t && 'text' in t ? String(t.text) : 'Ta aplikacja nie przekazała danych do modelu 3D. Wynik jest w treści rozmowy.')}</p>`;
    }
  };
  a.onhostcontextchanged = (c) => {
    if (c.theme) {
      ustawMotyw(c.theme);
      widok?.motyw(ciemny() ? CIEMNA : JASNA);
      wariant(wybrany);
    }
    if (c.displayMode) arkusz.dataset.tryb = c.displayMode;
  };
  await a.connect();
  app = a;
  ustawMotyw(a.getHostContext()?.theme);
  arkusz.dataset.tryb = a.getHostContext()?.displayMode ?? 'inline';
}

ustawMotyw();
if (window.__OSADZONY__) {
  window.pokazScene = (d) => pokaz(d, true);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
    ustawMotyw();
    widok?.motyw(ciemny() ? CIEMNA : JASNA);
    if (scena) wariant(wybrany);
  });
} else if (window.__SCENA__) pokaz(window.__SCENA__);
else
  void polacz().catch(() => {
    arkusz.innerHTML = '<p class="stan">Ten widok otwiera się wewnątrz rozmowy, w której policzono chłonność.</p>';
  });
