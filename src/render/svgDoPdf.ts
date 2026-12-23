import type PDFDocument from 'pdfkit';

/**
 * Przenosi do PDF rysunki z `rzut.ts` i `aksonometria.ts` jako wektory: linie są ostre w każdym powiększeniu,
 * a tekst da się zaznaczyć. Obsługuje tylko te elementy SVG, których używają nasze rysunki.
 */
type Pdf = InstanceType<typeof PDFDocument>;
interface Wezel {
  tag: string;
  a: Record<string, string>;
  dzieci: (Wezel | string)[];
}

const ODKODUJ: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"' };
const tekstem = (s: string) => s.replace(/&(?:amp|lt|gt|quot);/g, (e) => ODKODUJ[e] as string);

export function czytajSvg(svg: string): Wezel {
  const korzen: Wezel = { tag: 'korzen', a: {}, dzieci: [] };
  const stos = [korzen];
  for (const [, zamyka, tag, atr = '', samo, tekst] of svg.matchAll(
    /<(\/)?([a-zA-Z]+)((?:\s+[\w:-]+="[^"]*")*)\s*(\/)?>|([^<]+)/g,
  )) {
    const rodzic = stos.at(-1) as Wezel;
    if (tekst !== undefined) rodzic.dzieci.push(tekstem(tekst));
    else if (zamyka) stos.pop();
    else {
      const w: Wezel = {
        tag: tag as string,
        a: Object.fromEntries([...atr.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])),
        dzieci: [],
      };
      rodzic.dzieci.push(w);
      if (!samo) stos.push(w);
    }
  }
  return korzen.dzieci[0] as Wezel;
}

/** Kroje: nazwa zarejestrowana w dokumencie dla grubości zwykłej i półgrubej. */
export interface KrojeRysunku {
  zwykly: string;
  polgruby: string;
}

export function rysujSvg(doc: Pdf, svg: string, x: number, y: number, skala: number, kroje: KrojeRysunku): void {
  doc.save();
  doc.translate(x, y).scale(skala);
  for (const d of czytajSvg(svg).dzieci) if (typeof d !== 'string') element(doc, d, {}, kroje);
  doc.restore();
}

function element(doc: Pdf, w: Wezel, odziedziczone: Record<string, string>, kroje: KrojeRysunku): void {
  if (w.tag === 'defs') return;
  const a = { ...odziedziczone, ...w.a };
  const n = (k: string, domyslnie = 0) => (a[k] === undefined ? domyslnie : Number.parseFloat(a[k]));
  doc.save();
  if (w.a.transform) przeksztalc(doc, w.a.transform);
  switch (w.tag) {
    case 'g': {
      const { transform: _, 'clip-path': kadr, ...dalej } = a;
      if (kadr) doc.rect(0, 0, n('szer', 5000), n('wys', 5000)).clip();
      for (const d of w.dzieci) if (typeof d !== 'string') element(doc, d, dalej, kroje);
      break;
    }
    case 'path':
      if (a.d) sciezka(doc, a.d, a);
      break;
    case 'rect': {
      const [szer, wys] = [a.width, a.height].map((v) => (v?.endsWith('%') ? 5000 : Number(v)));
      const [x, y] = [n('x'), n('y')];
      sciezka(doc, `M${x} ${y}h${szer}v${wys}h-${szer}Z`, a);
      break;
    }
    case 'circle':
      doc.circle(n('cx'), n('cy'), n('r'));
      wypelnijIObrysuj(doc, a);
      break;
    case 'text':
      napis(doc, w.dzieci.filter((d) => typeof d === 'string').join(''), a, kroje);
      break;
  }
  doc.restore();
}

function przeksztalc(doc: Pdf, t: string): void {
  for (const [, nazwa, arg = ''] of t.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const [p = 0, q, r] = arg.split(/[\s,]+/).map(Number);
    if (nazwa === 'translate') doc.translate(p, q ?? 0);
    else if (nazwa === 'scale') doc.scale(p, q ?? p);
    else if (nazwa === 'rotate') doc.rotate(p, q === undefined ? {} : { origin: [q, r ?? 0] });
  }
}

const widoczny = (k: string | undefined): k is string => !!k && k !== 'none';

function wypelnijIObrysuj(doc: Pdf, a: Record<string, string>): void {
  const wyp = a.fill ?? '#000';
  const jest = widoczny(wyp) && !wyp.startsWith('url');
  const obrys = widoczny(a.stroke);
  if (jest) doc.fillColor(wyp, a['fill-opacity'] ? Number(a['fill-opacity']) : 1);
  if (obrys) {
    doc.strokeColor(a.stroke as string, a['stroke-opacity'] ? Number(a['stroke-opacity']) : 1);
    doc.lineWidth(Number(a['stroke-width'] ?? 1));
    doc.lineJoin(a['stroke-linejoin'] === 'round' ? 'round' : 'miter');
    doc.lineCap(a['stroke-linecap'] === 'round' ? 'round' : 'butt');
    const kreski = a['stroke-dasharray']?.split(/[\s,]+/).map(Number);
    if (kreski?.length) doc.dash(kreski as unknown as number, {});
    else doc.undash();
  }
  const zasada = a['fill-rule'] === 'evenodd' ? 'even-odd' : 'non-zero';
  if (jest && obrys) doc.fillAndStroke(undefined, undefined, zasada);
  else if (jest) doc.fill(zasada);
  else if (obrys) doc.stroke();
}

function sciezka(doc: Pdf, d: string, a: Record<string, string>): void {
  if (a.fill?.startsWith('url(#')) {
    kreskowanie(doc, d, a.fill.slice(5, -1));
    doc.path(d);
    wypelnijIObrysuj(doc, { ...a, fill: 'none' });
  } else {
    doc.path(d);
    wypelnijIObrysuj(doc, a);
  }
  // Kreski wymiarowe na końcach linii.
  if (a['marker-start']) {
    const p = [...d.matchAll(/-?\d+(?:\.\d+)?/g)].map((m) => Number(m[0]));
    const [x0, y0, x1, y1] = p as [number, number, number, number];
    const kat = Math.atan2(y1 - y0, x1 - x0) - Math.PI / 4;
    const [dx, dy] = [Math.cos(kat) * 4, Math.sin(kat) * 4];
    for (const [x, y] of [
      [x0, y0],
      [x1, y1],
    ] as const)
      doc
        .path(`M${x - dx} ${y - dy}L${x + dx} ${y + dy}`)
        .undash()
        .lineWidth(1.3)
        .stroke(a.stroke as string);
  }
}

/** Szrafowanie zamiast wzoru wypełnienia: linie przycięte do kształtu drukują się równo. */
function kreskowanie(doc: Pdf, d: string, wzor: string): void {
  const p = [...d.matchAll(/(-?\d+(?:\.\d+)?)[ ,](-?\d+(?:\.\d+)?)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  if (!p.length) return;
  const [xs, ys] = [p.map((q) => q[0] as number), p.map((q) => q[1] as number)];
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const rampa = wzor.endsWith('rampa');
  doc.save();
  doc.path(d).clip();
  if (rampa) doc.rect(x0, y0, x1 - x0, y1 - y0).fill('#cfd4d9');
  doc.undash().lineWidth(rampa ? 0.7 : 0.55);
  if (rampa) for (let y = y0 + 2.5; y < y1; y += 5) doc.moveTo(x0, y).lineTo(x1, y);
  else for (let k = x0 - (y1 - y0); k < x1; k += 8.5) doc.moveTo(k, y1).lineTo(k + (y1 - y0), y0);
  doc.stroke(rampa ? '#8a939b' : '#7b848b');
  doc.restore();
}

function napis(doc: Pdf, t: string, a: Record<string, string>, kroje: KrojeRysunku): void {
  const r = Number(a['font-size'] ?? 12);
  doc.font(Number(a['font-weight'] ?? 400) >= 500 ? kroje.polgruby : kroje.zwykly).fontSize(r);
  const szer = doc.widthOfString(t);
  const x = Number(a.x ?? 0) - szer * ({ middle: 0.5, end: 1 }[a['text-anchor'] ?? ''] ?? 0);
  // „central” w SVG to środek wersalików, a pdfkit chce górnej krawędzi wiersza.
  const y = Number(a.y ?? 0) - (a['dominant-baseline'] === 'central' ? r * 0.62 : r * 0.96);
  const wiersz = { lineBreak: false } as const;
  if (a['paint-order'] === 'stroke' && Number(a['stroke-width'] ?? 0) > 0) {
    // Biała otoczka pod opisem, żeby dało się go przeczytać na liniach.
    doc.undash().lineWidth(Number(a['stroke-width'])).lineJoin('round').strokeColor('#fff').fillColor('#fff');
    doc.text(t, x, y, { ...wiersz, stroke: true, fill: true });
  }
  doc.fillColor(a.fill ?? '#000', 1).text(t, x, y, wiersz);
}
