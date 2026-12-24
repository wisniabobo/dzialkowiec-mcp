import type { Linia, XY } from '../render/scena.js';
import type { ElementCad, RysunekCad, Warstwa } from './rysunek.js';

/**
 * Zapis i odczyt DXF bez zewnętrznych bibliotek, żeby działał też w przeglądarce.
 * Zapisujemy R12 (ASCII): najstarszy format, który bez pytań otwiera AutoCAD, LibreCAD, QCAD, FreeCAD i BricsCAD.
 * Budynki mają grubość równą wysokości, więc w widoku 3D od razu widać bryły.
 */
const CP1250 = 'ĄĆĘŁŃÓŚŹŻąćęłńóśźż°±„”–';
const KODY = [
  0xa5, 0xc6, 0xca, 0xa3, 0xd1, 0xd3, 0x8c, 0x8f, 0xaf, 0xb9, 0xe6, 0xea, 0xb3, 0xf1, 0xf3, 0x9c, 0x9f, 0xbf, 0xb0,
  0xb1, 0x84, 0x94, 0x96,
];
/** Strona 1250 nie ma „²”, więc piszemy m2, tak jak na polskich rysunkach. */
const naCp1250 = (s: string): Uint8Array =>
  Uint8Array.from(s.replaceAll('²', '2'), (c) => {
    const k = CP1250.indexOf(c);
    return k >= 0 ? (KODY[k] as number) : c.charCodeAt(0) < 128 ? c.charCodeAt(0) : 63;
  });

export function zapiszDxf(r: RysunekCad): Uint8Array {
  const o: string[] = [];
  const g = (kod: number, v: string | number) => o.push(String(kod), String(v));
  const n = (v: number) => v.toFixed(3);
  const punkty = r.elementy.flatMap((e) => (e.t === 'linia' || e.t === 'sciana' ? e.p : [e.p]));
  const skrajne = (i: 0 | 1, f: (...v: number[]) => number) => punkty.reduce((m, p) => f(m, p[i]), punkty[0]?.[i] ?? 0);

  g(0, 'SECTION');
  g(2, 'HEADER');
  g(9, '$ACADVER');
  g(1, 'AC1009');
  g(9, '$DWGCODEPAGE');
  g(3, 'ANSI_1250');
  g(9, '$INSUNITS');
  g(70, 6);
  g(9, '$EXTMIN');
  g(10, n(skrajne(0, Math.min)));
  g(20, n(skrajne(1, Math.min)));
  g(30, 0);
  g(9, '$EXTMAX');
  g(10, n(skrajne(0, Math.max)));
  g(20, n(skrajne(1, Math.max)));
  g(30, 0);
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'TABLES');
  g(0, 'TABLE');
  g(2, 'LTYPE');
  g(70, 2);
  for (const [nazwa, opis, wzor] of [
    ['CONTINUOUS', 'Solid line', []],
    ['DASHED', '__ __ __', [1.5, -0.8]],
  ] as [string, string, number[]][]) {
    g(0, 'LTYPE');
    g(2, nazwa);
    g(70, 0);
    g(3, opis);
    g(72, 65);
    g(73, wzor.length);
    g(40, n(wzor.reduce((s, v) => s + Math.abs(v), 0)));
    for (const v of wzor) g(49, n(v));
  }
  g(0, 'ENDTAB');
  g(0, 'TABLE');
  g(2, 'LAYER');
  g(70, r.warstwy.length);
  for (const w of r.warstwy) {
    g(0, 'LAYER');
    g(2, w.nazwa);
    g(70, 0);
    g(62, w.kolor);
    g(6, 'CONTINUOUS');
  }
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');
  g(0, 'SECTION');
  g(2, 'ENTITIES');
  for (const e of r.elementy) {
    if (e.t === 'linia') {
      g(0, 'POLYLINE');
      g(8, e.w);
      if (e.kreska) g(6, 'DASHED');
      g(66, 1);
      g(70, e.zamknieta ? 1 : 0);
      g(10, 0);
      g(20, 0);
      g(30, n(e.z ?? 0));
      if (e.h) g(39, n(e.h));
      for (const [x, y] of e.p) {
        g(0, 'VERTEX');
        g(8, e.w);
        g(10, n(x));
        g(20, n(y));
        g(30, n(e.z ?? 0));
      }
      g(0, 'SEQEND');
      g(8, e.w);
    } else if (e.t === 'sciana') {
      // Trójkąt zapisuje się jako czworokąt z powtórzonym ostatnim wierzchołkiem.
      g(0, '3DFACE');
      g(8, e.w);
      for (let i = 0; i < 4; i++) {
        const k = Math.min(i, e.p.length - 1);
        const [x, y] = e.p[k] as XY;
        g(10 + i, n(x));
        g(20 + i, n(y));
        g(30 + i, n(e.z[k] ?? 0));
      }
    } else if (e.t === 'kolo') {
      g(0, 'CIRCLE');
      g(8, e.w);
      g(10, n(e.p[0]));
      g(20, n(e.p[1]));
      g(30, 0);
      g(40, n(e.r));
    } else {
      g(0, 'TEXT');
      g(8, e.w);
      g(10, n(e.p[0]));
      g(20, n(e.p[1]));
      g(30, 0);
      g(40, n(e.h));
      g(1, e.s);
      if (e.kat) g(50, n(e.kat));
    }
  }
  g(0, 'ENDSEC');
  g(0, 'EOF');
  return naCp1250(`${o.join('\r\n')}\r\n`);
}

type Para = [number, string];
interface Obiekt {
  typ: string;
  pary: Para[];
  dzieci: Obiekt[];
}

const wartosc = (o: Obiekt, kod: number) => o.pary.find(([k]) => k === kod)?.[1];
const liczbaZ = (o: Obiekt, kod: number, domyslnie = 0) => {
  const v = Number.parseFloat(wartosc(o, kod) ?? '');
  return Number.isFinite(v) ? v : domyslnie;
};

/** Zdejmuje formatowanie MTEXT: „{\fArial|b0;Tekst\P}” → „Tekst”. */
const czystyTekst = (s: string) =>
  s
    .replace(/\\P/g, ' ')
    .replace(/\\[A-Za-z][^;\\]*;/g, '')
    .replace(/[{}]/g, '')
    .replace(/%%[dDcCpP]/g, (m) => ({ d: '°', c: 'Ø', p: '±' })[m.charAt(2).toLowerCase()] ?? '')
    .replace(/\\U\+([0-9A-Fa-f]{4})/g, (_, k: string) => String.fromCharCode(Number.parseInt(k, 16)))
    .trim();

const luk = (sx: number, sy: number, r: number, od: number, doo: number): Linia => {
  const zakres = doo > od ? doo - od : doo - od + 360;
  const ile = Math.max(4, Math.ceil(zakres / 6));
  return Array.from({ length: ile + 1 }, (_, i): XY => {
    const a = ((od + (zakres * i) / ile) * Math.PI) / 180;
    return [sx + r * Math.cos(a), sy + r * Math.sin(a)];
  });
};

/** Punkty polilinii z uwzględnieniem łuków zapisanych jako „bulge” (kod 42). */
function polilinia(v: { p: XY; b: number }[], zamknieta: boolean): Linia {
  const w: Linia = [];
  v.forEach(({ p, b }, i) => {
    w.push(p);
    const q = v[i + 1]?.p ?? (zamknieta ? v[0]?.p : undefined);
    if (!b || !q) return;
    const kat = 4 * Math.atan(b);
    const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (L < 1e-9) return;
    const r = L / (2 * Math.sin(kat / 2));
    const h = r * Math.cos(kat / 2);
    const sx = (p[0] + q[0]) / 2 - ((q[1] - p[1]) / L) * h;
    const sy = (p[1] + q[1]) / 2 + ((q[0] - p[0]) / L) * h;
    const a0 = Math.atan2(p[1] - sy, p[0] - sx);
    const ile = Math.max(2, Math.ceil(Math.abs(kat) / 0.12));
    for (let k = 1; k < ile; k++) {
      const a = a0 + (kat * k) / ile;
      w.push([sx + Math.abs(r) * Math.cos(a), sy + Math.abs(r) * Math.sin(a)]);
    }
  });
  return w;
}

const MAKS_ELEMENTOW = 60_000;

/** Czyta DXF (ASCII, dowolna wersja): linie, polilinie, okręgi, łuki, teksty i bloki. */
export function czytajDxf(dane: Uint8Array | string): RysunekCad {
  const t = typeof dane === 'string' ? dane : dekoduj(dane);
  if (t.startsWith('AutoCAD Binary DXF')) throw new Error('To binarny DXF. Zapisz go jako „DXF (ASCII)”.');
  if (/^AC10\d\d/.test(t)) throw new Error('To plik DWG. Zapisz rysunek jako DXF.');
  const l = t.split(/\r\n|\r|\n/);
  const pary: Para[] = [];
  for (let i = 0; i + 1 < l.length; i += 2) {
    const k = Number.parseInt(l[i] as string, 10);
    if (Number.isNaN(k)) break;
    pary.push([k, l[i + 1] as string]);
  }
  if (!pary.some(([k, v]) => k === 0 && v.trim() === 'SECTION')) throw new Error('To nie jest plik DXF.');

  // Obiekty: każdy zaczyna się kodem 0. Wierzchołki starych polilinii i atrybuty wchodzą pod swój obiekt.
  const sekcje = new Map<string, Obiekt[]>();
  let sekcja = '';
  let biezacy: Obiekt | null = null;
  let rodzic: Obiekt | null = null;
  for (let i = 0; i < pary.length; i++) {
    const [k, v0] = pary[i] as Para;
    const v = v0.trim();
    if (k !== 0) {
      biezacy?.pary.push([k, k === 1 || k === 3 ? v0 : v]);
      continue;
    }
    if (v === 'SECTION') {
      sekcja = (pary[i + 1]?.[1] ?? '').trim();
      sekcje.set(sekcja, []);
      biezacy = null;
      rodzic = null;
    } else if (v === 'ENDSEC' || v === 'EOF') {
      sekcja = '';
      biezacy = null;
      rodzic = null;
    } else if (sekcja) {
      const o: Obiekt = { typ: v, pary: [], dzieci: [] };
      if (rodzic && (v === 'VERTEX' || v === 'ATTRIB')) rodzic.dzieci.push(o);
      else {
        if (v !== 'SEQEND') sekcje.get(sekcja)?.push(o);
        rodzic = v === 'POLYLINE' || v === 'INSERT' ? o : null;
      }
      biezacy = o;
    }
  }

  const warstwy = new Map<string, Warstwa>();
  for (const o of sekcje.get('TABLES') ?? [])
    if (o.typ === 'LAYER' && wartosc(o, 2)) {
      const kolor = liczbaZ(o, 62, 7);
      const nazwa = wartosc(o, 2) as string;
      warstwy.set(nazwa, { nazwa, kolor: Math.abs(kolor), ...(kolor < 0 ? { ukryta: true } : {}) });
    }

  const bloki = new Map<string, { baza: XY; obiekty: Obiekt[] }>();
  let blok: { baza: XY; obiekty: Obiekt[] } | null = null;
  for (const o of sekcje.get('BLOCKS') ?? [])
    if (o.typ === 'BLOCK') {
      blok = { baza: [liczbaZ(o, 10), liczbaZ(o, 20)], obiekty: [] };
      bloki.set(wartosc(o, 2) ?? '', blok);
    } else if (o.typ === 'ENDBLK') blok = null;
    else blok?.obiekty.push(o);

  const e: ElementCad[] = [];
  type Zmiana = (p: XY) => XY;
  const dodaj = (o: Obiekt, f: Zmiana, skala: number, poziom: number, warstwaBloku?: string): void => {
    if (e.length >= MAKS_ELEMENTOW) return;
    const wl = wartosc(o, 8) ?? '0';
    const w = wl === '0' && warstwaBloku ? warstwaBloku : wl;
    if (!warstwy.has(w)) warstwy.set(w, { nazwa: w, kolor: 7 });
    const h = liczbaZ(o, 39) || undefined;
    const p10: XY = [liczbaZ(o, 10), liczbaZ(o, 20)];
    switch (o.typ) {
      case 'LINE':
        e.push({ t: 'linia', w, p: [f(p10), f([liczbaZ(o, 11), liczbaZ(o, 21)])], zamknieta: false });
        break;
      case 'LWPOLYLINE': {
        const v: { p: XY; b: number }[] = [];
        for (const [k, x] of o.pary) {
          if (k === 10) v.push({ p: [Number.parseFloat(x), 0], b: 0 });
          else if (k === 20 && v.length) (v.at(-1) as { p: XY }).p[1] = Number.parseFloat(x);
          else if (k === 42 && v.length) (v.at(-1) as { b: number }).b = Number.parseFloat(x);
        }
        const zamknieta = (liczbaZ(o, 70) & 1) === 1;
        if (v.length > 1) e.push({ t: 'linia', w, p: polilinia(v, zamknieta).map(f), zamknieta, h });
        break;
      }
      case 'POLYLINE': {
        const v = o.dzieci
          .filter((d) => d.typ === 'VERTEX')
          .map((d) => ({ p: [liczbaZ(d, 10), liczbaZ(d, 20)] as XY, b: liczbaZ(d, 42) }));
        const zamknieta = (liczbaZ(o, 70) & 1) === 1;
        const z = liczbaZ(o, 30) || undefined;
        if (v.length > 1) e.push({ t: 'linia', w, p: polilinia(v, zamknieta).map(f), zamknieta, z, h });
        break;
      }
      case 'CIRCLE':
        e.push({ t: 'kolo', w, p: f(p10), r: liczbaZ(o, 40) * skala });
        break;
      case 'ARC':
        e.push({
          t: 'linia',
          w,
          p: luk(p10[0], p10[1], liczbaZ(o, 40), liczbaZ(o, 50), liczbaZ(o, 51)).map(f),
          zamknieta: false,
        });
        break;
      case 'SOLID':
      case '3DFACE': {
        // SOLID ma dwa ostatnie wierzchołki na krzyż, a 3DFACE po kolei; powtórzony wierzchołek oznacza trójkąt.
        const kody = o.typ === 'SOLID' ? [10, 11, 13, 12] : [10, 11, 12, 13];
        const q = kody
          .map((k): XY => [liczbaZ(o, k), liczbaZ(o, k + 10)])
          .filter((p, i, t) => !i || p[0] !== t[i - 1]?.[0] || p[1] !== t[i - 1]?.[1]);
        e.push({ t: 'linia', w, p: q.map(f), zamknieta: true });
        break;
      }
      case 'SPLINE': {
        const q: XY[] = [];
        for (const [k, x] of o.pary) {
          if (k === 10) q.push([Number.parseFloat(x), 0]);
          else if (k === 20 && q.length) (q.at(-1) as XY)[1] = Number.parseFloat(x);
        }
        if (q.length > 1) e.push({ t: 'linia', w, p: q.map(f), zamknieta: (liczbaZ(o, 70) & 1) === 1 });
        break;
      }
      case 'TEXT':
      case 'MTEXT': {
        const s = czystyTekst(
          o.pary
            .filter(([k]) => k === 1 || k === 3)
            .map(([, x]) => x)
            .join(''),
        );
        if (s) e.push({ t: 'tekst', w, p: f(p10), s, h: (liczbaZ(o, 40, 1) || 1) * skala, kat: liczbaZ(o, 50) });
        break;
      }
      case 'INSERT': {
        const b = bloki.get(wartosc(o, 2) ?? '');
        if (!b || poziom > 6) break;
        const [sx, sy] = [liczbaZ(o, 41, 1), liczbaZ(o, 42, 1)];
        const a = (liczbaZ(o, 50) * Math.PI) / 180;
        const g: Zmiana = ([x, y]) => {
          const [u, v] = [(x - b.baza[0]) * sx, (y - b.baza[1]) * sy];
          return f([p10[0] + u * Math.cos(a) - v * Math.sin(a), p10[1] + u * Math.sin(a) + v * Math.cos(a)]);
        };
        for (const d of b.obiekty) dodaj(d, g, skala * Math.abs(sx), poziom + 1, w);
        break;
      }
    }
  };
  for (const o of sekcje.get('ENTITIES') ?? []) dodaj(o, (p) => p, 1, 0);

  // Rysunki architektów bywają w milimetrach albo centymetrach; tu wszystko jest w metrach.
  const jednostka = naMetry(sekcje.get('HEADER') ? pary : []);
  const wynik: RysunekCad = {
    tytul: '',
    uklad: 'nieznany',
    warstwy: [...warstwy.values()].filter((w) => e.some((x) => x.w === w.nazwa)),
    elementy: e,
  };
  return jednostka === 1 ? wynik : przeskaluj(wynik, jednostka);
}

/** $INSUNITS: 4 = mm, 5 = cm, 6 = m. */
function naMetry(pary: Para[]): number {
  const i = pary.findIndex(([k, v]) => k === 9 && v.trim() === '$INSUNITS');
  const v = i >= 0 ? Number.parseInt(pary[i + 1]?.[1] ?? '', 10) : 0;
  return v === 4 ? 0.001 : v === 5 ? 0.01 : 1;
}
const przeskaluj = (r: RysunekCad, k: number): RysunekCad => ({
  ...r,
  elementy: r.elementy.map((e) => {
    if (e.t === 'linia')
      return { ...e, p: e.p.map(([x, y]): XY => [x * k, y * k]), h: e.h && e.h * k, z: e.z && e.z * k };
    if (e.t === 'sciana') return { ...e, p: e.p.map(([x, y]): XY => [x * k, y * k]), z: e.z.map((v) => v * k) };
    const p: XY = [e.p[0] * k, e.p[1] * k];
    return e.t === 'kolo' ? { ...e, p, r: e.r * k } : { ...e, p, h: e.h * k };
  }),
});

function dekoduj(b: Uint8Array): string {
  const poczatek = new TextDecoder('latin1').decode(b.subarray(0, 4000));
  const strona = poczatek.match(/\$DWGCODEPAGE\s+3\s+(\S+)/)?.[1] ?? '';
  const utf = new TextDecoder('utf-8').decode(b);
  if (!utf.includes('\uFFFD')) return utf;
  return new TextDecoder(/1252/.test(strona) ? 'windows-1252' : 'windows-1250').decode(b);
}
