import { BladZrodla } from './blad.js';

/**
 * Wybór działek zapisany tak, jak ludzie naprawdę je podają: jeden identyfikator, lista numerów,
 * zakres „123/1-123/40” albo „123/*”, czyli wszystkie części powstałe z podziału działki 123.
 */
export interface Wybor {
  /** Podane wprost. Jeśli któregoś nie ma w ewidencji, trzeba o tym powiedzieć. */
  wprost: string[];
  /** Z zakresów. Numeracja miewa luki, więc brakujące numery pomijamy. */
  zakres: string[];
  /** Działki macierzyste z zapisu „123/*” (bez gwiazdki). */
  podzialy: string[];
}

const PELNY = /^(\d{6}_\d\.\d{4}\.(?:AR_\d+\.)?)([^\s|]+)$/;
const NUMER = /^(\d+)(?:\/(\d+))?$/;
const MAKS_ZAKRES = 5000;

/** Ujednolica myślniki i „od … do …”, usuwa słowa typu „działki nr” i spójniki. */
const oczysc = (t: string): string =>
  t
    .replace(/[–—−]/g, '-')
    .replace(/(?<![\p{L}\d])od\s+(\S+)\s+do\s+(\S+)/giu, '$1-$2')
    .replace(/(?<![\p{L}\d])(?:dzia[łl]k\p{L}*|dz|numer\p{L}*|nr|ewid\p{L}*|ew|oraz|i)(?![\p{L}\d])\.?/giu, ' ')
    .replace(/\s*-\s*/g, '-')
    .replace(/\s*\/\s*/g, '/');

const zlyZakres = (t: string, dlaczego: string) =>
  new BladZrodla('Wybór działek', `zakresu „${t}” nie da się rozwinąć: ${dlaczego}`, 400);

/** Rozwija „6509-6518”, „123/1-123/40” i „123/1-40”. Zwraca null, gdy to nie jest zakres. */
function zakresNumerow(t: string): string[] | null {
  const [a, b, ...reszta] = t.split('-');
  const od = a?.match(NUMER);
  const doo = b?.replace(PELNY, '$2').match(NUMER);
  if (!od || !doo || reszta.length) return null;
  const [m1, p1] = [Number(od[1]), od[2] === undefined ? null : Number(od[2])];
  const [m2, p2] = [Number(doo[1]), doo[2] === undefined ? null : Number(doo[2])];
  let numery: [number, number, (n: number) => string] | null = null;
  if (p1 === null && p2 === null) numery = [m1, m2, (n) => `${n}`];
  else if (p1 !== null && p2 !== null && m1 === m2) numery = [p1, p2, (n) => `${m1}/${n}`];
  else if (p1 !== null && p2 === null) numery = [p1, m2, (n) => `${m1}/${n}`];
  if (!numery) throw zlyZakres(t, 'podziały różnych działek trzeba wypisać osobno');
  if (numery[1] < numery[0]) throw zlyZakres(t, 'pierwszy numer jest większy od ostatniego');
  if (numery[1] - numery[0] >= MAKS_ZAKRES) throw zlyZakres(t, `obejmuje ponad ${MAKS_ZAKRES} numerów`);
  const [poczatek, koniec, zapis] = numery;
  return Array.from({ length: koniec - poczatek + 1 }, (_, i) => zapis(poczatek + i));
}

/**
 * Czyta wybór działek. `przedrostek` to początek identyfikatora („141201_1.0001.”), gdy wynika
 * z wcześniejszego wyszukania obrębu po nazwie. Zwraca null, gdy tekst nie jest wyborem działek.
 */
export function rozwinWybor(tekst: string, przedrostek = ''): Wybor | null {
  const czesci = oczysc(tekst)
    .split(/[\s,;+]+/)
    .filter(Boolean);
  if (!czesci.length) return null;
  const w: Wybor = { wprost: [], zakres: [], podzialy: [] };
  let p = przedrostek;
  for (const c of czesci) {
    const pelny = c.match(PELNY);
    if (pelny) p = pelny[1] as string;
    if (!p) return null;
    const numer = pelny ? (pelny[2] as string) : c;
    const zakres = numer.includes('-') ? zakresNumerow(numer) : null;
    if (zakres) w.zakres.push(...zakres.map((n) => p + n));
    else if (/^\d+\/\*$/.test(numer)) w.podzialy.push(p + numer.slice(0, -2));
    else if (pelny ? !numer.includes('*') : NUMER.test(numer)) w.wprost.push(p + numer);
    else return null;
  }
  const bez = <T>(t: T[]) => [...new Set(t)];
  return {
    wprost: bez(w.wprost),
    zakres: bez(w.zakres).filter((z) => !w.wprost.includes(z)),
    podzialy: bez(w.podzialy),
  };
}

/** „Krzewina 134, 135-140” → nazwa obrębu, pierwszy numer i cała lista numerów. */
export function rozbijObreb(tekst: string): { nazwa: string; pierwszy: string; numery: string } | null {
  const m = oczysc(tekst)
    .trim()
    .replace(/\s+/g, ' ')
    .match(/^(\D*[^\d\s,;])[,\s]+(\d[\d/*,;\s-]*)$/);
  const pierwszy = m?.[2]?.match(/^\d+(?:\/\d+)?/)?.[0];
  return m && pierwszy ? { nazwa: m[1] as string, pierwszy, numery: m[2] as string } : null;
}

const rozbij = (id: string) => {
  const m = id.match(PELNY);
  const n = m?.[2]?.match(NUMER);
  return {
    p: m?.[1] ?? '',
    numer: m?.[2] ?? id,
    a: n ? Number(n[1]) : NaN,
    b: n?.[2] === undefined ? -1 : Number(n[2]),
  };
};

/**
 * Najkrótszy zapis zbioru działek, np. „141201_1.0001.6509-6518, 6520”.
 * Ten sam zapis rozumie `rozwinWybor`, więc można go wkleić do następnego zapytania.
 */
export function skrocDzialki(idy: string[]): string {
  const d = idy
    .map(rozbij)
    .sort((x, y) => x.p.localeCompare(y.p) || x.a - y.a || x.b - y.b || x.numer.localeCompare(y.numer));
  const wynik: string[] = [];
  let p = '';
  for (let i = 0; i < d.length; ) {
    const pierwszy = d[i] as (typeof d)[number];
    let j = i;
    for (; j + 1 < d.length; j++) {
      const [x, y] = [d[j] as typeof pierwszy, d[j + 1] as typeof pierwszy];
      const nastepna = x.b < 0 ? y.b < 0 && y.a === x.a + 1 : y.a === x.a && y.b === x.b + 1;
      if (y.p !== pierwszy.p || !nastepna) break;
    }
    const ostatni = d[j] as typeof pierwszy;
    // Zakres ma sens od trzech kolejnych numerów; przy dwóch lista jest równie krótka.
    if (j - i < 2) j = i;
    wynik.push(`${pierwszy.p === p ? '' : pierwszy.p}${pierwszy.numer}${j > i ? `-${ostatni.numer}` : ''}`);
    p = pierwszy.p;
    i = j + 1;
  }
  return wynik.join(', ');
}
