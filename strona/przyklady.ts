/**
 * Pobiera i liczy przykłady 3D na stronę. Wynik (same sceny) trafia do strona/przyklady/*.json, więc strona
 * buduje się potem bez sieci. Uruchamiać po zmianach w silniku:
 *
 *   node scripts/ts.mjs strona/przyklady.ts [nazwa …]
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { type Blok, policzBlok, type TerenBloku } from '../nauka/bloki.js';
import { odszukaj, type ParametryChlonnosci, policz, type Teren, wczytaj } from '../src/analiza.js';
import type { Otoczenie } from '../src/engine/typy.js';
import { pole, przeciecie } from '../src/geo/geometria.js';
import { type Scena, scenaWyniku, zbudujScene } from '../src/render/scena.js';

/** Prawdziwe bloki: wynik z porównania, a na nim obrys budynku, który tam stoi. */
const STOJACE: Record<string, string> = {
  'krakow-zakret': '126102_9.0042.796',
  'krakow-dwa-bloki': '126104_9.0019.31/69',
};
/** Niezabudowane tereny z limitami przyjętymi do przykładu. */
const TERENY: Record<string, { dzialka: string } & ParametryChlonnosci> = {
  szeregowce: {
    dzialka: '142106_2.0015.1686/7',
    zabudowa: 'szeregowa',
    ustalenia: { intensywnosc: 0.6, zabudowa: 0.3, wysokosc: 9.5, zielen: 0.45, miejscNaMieszkanie: 2 },
  },
  'dom-na-dwoch-dzialkach': {
    // Każda z osobna jest za wąska: 7 i 11 m.
    dzialka: '141804_5.0037.105/4, 141804_5.0037.105/2',
    zabudowa: 'jednorodzinna',
    ustalenia: { zabudowa: 0.35, wysokosc: 9.5, zielen: 0.4 },
    zalozenia: { ileDomow: 1 },
  },
  biurowiec: {
    dzialka: '226201_1.0011.5235/12',
    zabudowa: 'biurowa',
    ustalenia: { intensywnosc: 1.5, wysokosc: 16, zielen: 0.2 },
  },
  hala: {
    dzialka: '022306_2.0007.23/3',
    zabudowa: 'magazynowa',
    ustalenia: { zabudowa: 0.6, wysokosc: 15, zielen: 0.15 },
  },
};

async function teren(dzialka: string): Promise<Teren> {
  const t = await odszukaj(dzialka);
  if (!('wybor' in t)) throw new Error(`nie ma działki ${dzialka}`);
  return wczytaj(t.wybor);
}

const zapisz = (nazwa: string, s: Scena) => {
  const plik = `strona/przyklady/${nazwa}.json`;
  writeFileSync(plik, `${JSON.stringify(s)}\n`);
  const w = s.warianty[0];
  console.log(
    `${nazwa}: ${s.tytul}, ${s.powierzchnia} m², ${w?.uzytkowa} m² (${w?.nazwa}), sąsiadów ${s.sasiedzi.length}, ${Math.round(readFileSync(plik).length / 1024)} KB`,
  );
};

const wybrane = process.argv.slice(2);
const chce = (n: string) => !wybrane.length || wybrane.includes(n);
const przypadki = JSON.parse(readFileSync('nauka/przyklad.json', 'utf8')) as { blok: Blok; teren: TerenBloku }[];
for (const [nazwa, dzialka] of Object.entries(STOJACE).filter(([n]) => chce(n))) {
  const p = przypadki.find((x) => x.blok.dzialka === dzialka);
  if (!p) throw new Error(`brak danych ${dzialka}`);
  const t = await teren(dzialka);
  const w = policzBlok(p.blok, p.teren);
  if ('odpada' in w) throw new Error(w.odpada);
  const otoczenie: Otoczenie = {
    drogi: t.osm?.drogi ?? [],
    // Sam blok zostaje w osobnej warstwie, więc z otoczenia wypada.
    budynki: (t.osm?.budynki ?? []).filter((b) => pole(przeciecie(b.rzut, w.stoi)) < 0.2 * pole(b.rzut)),
  };
  const e = t.ewid[0];
  const s = scenaWyniku(w.wynik, {
    analiza: 'przyklad',
    tytul: dzialka,
    miejsce: e ? `${e.gmina}, obręb ${e.obreb}` : '',
    szerokosc: t.szerokosc,
    dlugosc: t.dlugosc,
    otoczenie,
  });
  const z = (v: number) => Math.round(v * 100) / 100;
  s.stoi = w.stoi.map((r) => ({ r: r.map((q) => [z(q.x), z(q.y)]), n: p.blok.n, h: 1 + 3 * p.blok.n }));
  zapisz(nazwa, s);
}
for (const [nazwa, { dzialka, ...parametry }] of Object.entries(TERENY).filter(([n]) => chce(n))) {
  const a = policz(await teren(dzialka), parametry);
  zapisz(nazwa, zbudujScene(a));
}
