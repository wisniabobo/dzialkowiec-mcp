/**
 * Z transakcji, obrysów budynków i rejestru pozwoleń wylicza wzorce, z których korzysta silnik:
 * ile lokali mieści się na metrze rzutu, jakie są mieszkania, trakty, hale i jak długo czeka się na pozwolenie.
 * Wynik to same zbiorcze liczby, bez adresów, nazwisk i identyfikatorów.
 *
 *   node nauka/4-wzorce.mjs <katalog-danych>
 */
import {
  createReadStream,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { createInflateRaw, gunzipSync } from 'node:zlib';
import { NAZWY_WOJEWODZTW } from './wspolne.mjs';

const DANE = process.argv[2] ?? 'dane-nauka';
const wiersze = (plik) =>
  gunzipSync(readFileSync(plik))
    .toString('utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split('\t'));
const kwantyl = (v, p) => {
  if (!v.length) return null;
  const s = [...v].sort((a, b) => a - b);
  const i = p * (s.length - 1);
  const a = Math.floor(i);
  return s[a] + ((s[a + 1] ?? s[a]) - s[a]) * (i - a);
};
const zaokr = (v, m = 3) => (v === null ? null : Number(v.toFixed(m)));
const piatka = (v, m = 3) => [0.1, 0.25, 0.5, 0.75, 0.9].map((p) => zaokr(kwantyl(v, p), m));
const srednia = (v) => v.reduce((a, b) => a + b, 0) / v.length;

// ---------- budynki i lokale ----------
const NR_LOKALU = /^(.*_BUD)\.([A-Za-z]?)(\d+)([A-Za-z]?)_LOK$/;
const powiaty = readdirSync(join(DANE, 'lokale'))
  .filter((f) => f.endsWith('.gz'))
  .map((f) => f.slice(0, 4));
const licznik = { transakcje: 0, budynkiSprzedane: 0, budynki: 0, budynkiZLokalami: 0 };
const probka = [];
const mieszkania = {};
const wszystkieNowe = [];
const niemieszkalne = { hala: [], biuro: [], sklep: [] };
const domy = [];
const domyZPowierzchnia = [];
const powDomow = {};
const uzytkowe = { biurowa: [], handlowa: [], magazynowa: [] };
const RODZAJ_UZYTKOWY = {
  biurowy: 'biurowa',
  handlowoUslugowy: 'handlowa',
  przemyslowy: 'magazynowa',
  zbiornikiSilosyMagazyny: 'magazynowa',
};
/** Powierzchnia użytkowa budynku z transakcji; gdy sprzedano go kilka razy, mediana. */
const powierzchnie = (katalog, p) => {
  const plik = join(DANE, katalog, `${p}.tsv.gz`);
  const m = new Map();
  if (existsSync(plik))
    for (const [id, pow, ...reszta] of wiersze(plik)) {
      const v = Number(pow.replace(',', '.'));
      const w = m.get(id) ?? { v: [], reszta };
      w.v.push(v);
      if (katalog === 'domy' && reszta[1] === 'P') w.nowyOd = Math.min(w.nowyOd ?? 9999, Number(reszta[0]));
      m.set(id, w);
    }
  licznik.budynkiSprzedane += [...m.values()].reduce((a, w) => a + w.v.length, 0);
  return m;
};

for (const p of powiaty) {
  const lokale = wiersze(join(DANE, 'lokale', `${p}.tsv.gz`));
  licznik.transakcje += lokale.length;
  const nowe = [];
  const wBudynku = new Map();
  for (const [id, funkcja, , kond, pow, , rok, rynek] of lokale) {
    const m = Number((pow ?? '').replace(',', '.'));
    if (!(m >= 8 && m <= 400)) continue;
    const mieszkalny = funkcja === 'mieszkalna';
    if (mieszkalny && rynek === 'P' && Number(rok) >= 2021 && m >= 15 && m <= 200) nowe.push(m);
    const nr = id.match(NR_LOKALU);
    if (!nr) continue;
    const b = wBudynku.get(nr[1]) ?? new Map();
    b.set(id, { litera: nr[2] || nr[4], nr: Number(nr[3]), mieszkalny, m, kond, rok: Number(rok), rynek });
    wBudynku.set(nr[1], b);
  }
  wszystkieNowe.push(...nowe);
  if (nowe.length >= 60)
    mieszkania[p] = [nowe.length, zaokr(srednia(nowe), 1), ...[0.25, 0.5, 0.75].map((q) => zaokr(kwantyl(nowe, q), 1))];

  const zDomow = powierzchnie('domy', p);
  const zUzytkowych = powierzchnie('uzytkowe', p);
  const plikBudynkow = join(DANE, 'budynki', `${p}.tsv.gz`);
  if (!existsSync(plikBudynkow)) continue;
  for (const [id, k, , rodzaj, pzT, obwT, szerT, dlT, wypT] of wiersze(plikBudynkow)) {
    licznik.budynki++;
    const [n, pz, obwod, szer, dl, wyp] = [k, pzT, obwT, szerT, dlT, wypT].map(Number);
    if (/^(magazyn|produkcyjny|budynek magazynowy)/.test(rodzaj) && pz >= 1000 && wyp > 0.7)
      niemieszkalne.hala.push([szer, dl, n]);
    if (/siedziba firmy/.test(rodzaj) && pz >= 300 && n >= 3 && wyp > 0.6) niemieszkalne.biuro.push([szer, dl, n]);
    if (/^(dom towarowy|obiekt handlowo|supermarket|hipermarket)/.test(rodzaj) && pz >= 400 && n <= 2 && wyp > 0.7)
      niemieszkalne.sklep.push([szer, dl, n]);
    if (rodzaj === 'budynek jednorodzinny' && n >= 1 && n <= 3 && pz >= 50 && pz <= 400 && domy.length < 2e6)
      domy.push([pz, szer, dl]);

    const dom = rodzaj === 'budynek jednorodzinny' && n >= 1 && n <= 3 && pz >= 50 ? zDomow.get(id) : undefined;
    if (dom) {
      const m2 = kwantyl(dom.v, 0.5);
      const rokDomu = dom.nowyOd ?? 0;
      domyZPowierzchnia.push({ n, pz, obwod, m2, rok: rokDomu });
      if (rokDomu >= 2019) (powDomow[p] ??= []).push(m2);
    }
    const uz = zUzytkowych.get(id);
    if (uz && n >= 1 && pz >= 100 && /siedziba|handlow|magazyn|produkcyjny|centrum/.test(rodzaj))
      uzytkowe[RODZAJ_UZYTKOWY[uz.reszta[0]]]?.push(kwantyl(uz.v, 0.5) / (pz * n));
    const L = wBudynku.get(id);
    if (!L || !/wielorodz/.test(rodzaj) || !(n >= 1) || !(pz > 60)) continue;
    licznik.budynkiZLokalami++;
    const w = [...L.values()];
    const numery = [...new Set(w.map((x) => x.nr))].sort((a, b) => a - b);
    // Znamy co najmniej 60% lokali i numeracja jest ciągła: średnia × liczba lokali dobrze oddaje całość.
    const wszystkich = numery.at(-1);
    const znane = numery.length / wszystkich;
    const lata = w.filter((x) => x.rynek === 'P' && x.rok).map((x) => x.rok);
    const rok = lata.length ? Math.min(...lata) : 0;
    if (w.some((x) => x.litera) || numery.length < 10 || znane < 0.6 || numery[0] > 3 || n < 3 || rok < 2008) continue;
    const kondygnacje = Array(n + 1).fill(0);
    let opisane = 0;
    for (const x of w) {
      const i = Number(x.kond);
      if (Number.isInteger(i) && i >= 1 && i <= n) {
        kondygnacje[i] += x.m / znane;
        opisane++;
      }
    }
    probka.push({
      p,
      n,
      pz,
      obwod,
      rok,
      lokali: wszystkich,
      lokale: srednia(w.map((x) => x.m)) * wszystkich,
      mieszkaniowy: w.filter((x) => x.mieszkalny).reduce((s, x) => s + x.m, 0) / w.reduce((s, x) => s + x.m, 0),
      kondygnacje:
        opisane === w.length && kondygnacje.slice(1).filter(Boolean).length >= n - 1 ? kondygnacje.slice(1) : null,
    });
  }
}

/** Głębokość i długość prostokąta o tym samym polu i obwodzie: dla litery L daje szerokość skrzydła. */
const trakt = ({ pz, obwod }) => {
  const r = obwod ** 2 - 16 * pz;
  return r > 0 ? (obwod - Math.sqrt(r)) / 4 : Math.sqrt(pz);
};
const grupa = (n) => (n >= 11 ? '11+' : n >= 9 ? '9-10' : n >= 7 ? '7-8' : String(n));
const wgKondygnacji = {};
for (const w of probka) {
  const g = (wgKondygnacji[grupa(w.n)] ??= { sprawnosc: [], parter: [], typowe: [], ostatnia: [] });
  g.sprawnosc.push(w.lokale / (w.pz * w.n));
  if (!w.kondygnacje) continue;
  const k = w.kondygnacje.map((v) => v / w.pz);
  g.parter.push(k[0]);
  g.ostatnia.push(k.at(-1));
  if (w.n > 2) g.typowe.push(kwantyl(k.slice(1, -1), 0.5));
}
const zProfilem = probka.filter((w) => w.kondygnacje);
const typowe = zProfilem.map((w) =>
  kwantyl(
    w.kondygnacje.slice(1, -1).map((v) => v / w.pz),
    0.5,
  ),
);

// ---------- pozwolenia ----------
/** Czyta CSV z archiwum ZIP strumieniowo; pola mogą mieć w cudzysłowie średniki i znaki końca wiersza. */
async function* rekordy(zip) {
  const naglowek = Buffer.alloc(30);
  const uchwyt = openSync(zip, 'r');
  readSync(uchwyt, naglowek, 0, 30, 0);
  const start = 30 + naglowek.readUInt16LE(26) + naglowek.readUInt16LE(28);
  const strumien = createReadStream(zip, { start }).pipe(createInflateRaw());
  let pole = '';
  let rekord = [];
  let wCudzyslowie = false;
  let poCudzyslowie = false;
  const dekoder = new TextDecoder('utf-8');
  for await (const kawalek of strumien) {
    const t = dekoder.decode(kawalek, { stream: true });
    let od = 0;
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (wCudzyslowie) {
        if (c === 34) {
          pole += t.slice(od, i);
          od = i + 1;
          wCudzyslowie = false;
          poCudzyslowie = true;
        }
      } else if (c === 34) {
        if (poCudzyslowie) pole += '"';
        else pole += t.slice(od, i);
        od = i + 1;
        wCudzyslowie = true;
        poCudzyslowie = false;
      } else if (c === 59 || c === 10) {
        rekord.push(pole + t.slice(od, i));
        pole = '';
        od = i + 1;
        poCudzyslowie = false;
        if (c === 10) {
          yield rekord;
          rekord = [];
        }
      } else poCudzyslowie = false;
    }
    pole += t.slice(od);
  }
}

const dzis = process.env.DATA ?? new Date().toISOString().slice(0, 10);
const lataTemu = (n) => `${Number(dzis.slice(0, 4)) - n}${dzis.slice(4)}`;
const czasy = { blok: {}, dom: {} };
let decyzji = 0;
let rekordowPozwolen = 0;
await Promise.all(
  Object.values(NAZWY_WOJEWODZTW).map(async (w) => {
    const plik = join(DANE, 'pozwolenia', `${w}.zip`);
    if (!existsSync(plik)) return;
    const widziane = new Set();
    let k = null;
    for await (const r of rekordy(plik)) {
      if (!k) {
        k = Object.fromEntries(r.map((nazwa, i) => [nazwa.replace(/^\uFEFF/, '').trim(), i]));
        continue;
      }
      rekordowPozwolen++;
      const kategoria = (r[k.kategoria] ?? '').trim();
      const rodzaj = kategoria === 'XIII' ? 'blok' : kategoria === 'I' ? 'dom' : null;
      const wydano = (r[k.data_wydania_decyzji] ?? '').slice(0, 10);
      const klucz = `${r[k.numer_urzad]}|${r[k.nazwa_organu]}|${wydano}`;
      if (widziane.has(klucz)) continue;
      widziane.add(klucz);
      decyzji++;
      if (!rodzaj || wydano < lataTemu(3) || !/^budowa nowego/.test(r[k.nazwa_zamierzenia_bud] ?? '')) continue;
      const dni = (Date.parse(wydano) - Date.parse((r[k.data_wplywu_wniosku] ?? '').slice(0, 10))) / 86_400_000;
      if (!(dni >= 0 && dni < 1500)) continue;
      // Duże miasta nie wypełniają kodu TERC, ale podają jednostkę ewidencyjną („126105_9”).
      const powiat =
        ((r[k.terc] ?? '').trim().padStart(7, '0') || '0').slice(0, 4).replace('0000', '') ||
        (r[k.jednosta_numer_ew] ?? '').slice(0, 4);
      if (!/^\d{4}$/.test(powiat)) continue;
      (czasy[rodzaj][powiat] ??= []).push(dni);
    }
  }),
);
const opisCzasu = (c) => {
  const powiaty = {};
  for (const [p, v] of Object.entries(c))
    if (v.length >= 12) powiaty[p] = [v.length, Math.round(kwantyl(v, 0.5)), Math.round(kwantyl(v, 0.75))];
  const v = Object.values(c).flat();
  return { kraj: [v.length, Math.round(kwantyl(v, 0.5)), Math.round(kwantyl(v, 0.75))], powiaty };
};

const noweDomy = domyZPowierzchnia.filter((d) => d.rok >= 2019);
const nowePietrowe = noweDomy.filter((d) => d.n === 2);

// ---------- zapis ----------
const KLASY = [30, 40, 50, 60, 75];
const wynik = {
  stan: dzis,
  zrodla: {
    transakcje: licznik.transakcje + licznik.budynkiSprzedane,
    budynki: licznik.budynki,
    decyzje: decyzji,
    budynkiWProbie: probka.length,
    lokaleWProbie: probka.reduce((s, w) => s + w.lokali, 0),
    noweMieszkania: wszystkieNowe.length,
  },
  blok: {
    /** Lokale na typowym piętrze / powierzchnia rzutu: kwantyle 10, 25, 50, 75, 90%. */
    typowePietro: piatka(typowe),
    wgKondygnacji: Object.fromEntries(
      ['3', '4', '5', '6', '7-8', '9-10', '11+'].flatMap((g) => {
        const x = wgKondygnacji[g];
        return x
          ? [
              [
                g,
                {
                  budynkow: x.sprawnosc.length,
                  sprawnosc: piatka(x.sprawnosc),
                  parter: zaokr(kwantyl(x.parter, 0.5)),
                  typowe: zaokr(kwantyl(x.typowe, 0.5)),
                  ostatnia: zaokr(kwantyl(x.ostatnia, 0.5)),
                },
              ],
            ]
          : [];
      }),
    ),
    trakt: piatka(probka.map(trakt), 1),
    dlugosc: piatka(
      probka.map((w) => w.pz / trakt(w)),
      1,
    ),
    rzut: piatka(
      probka.map((w) => w.pz),
      0,
    ),
  },
  mieszkanie: {
    srednia: zaokr(srednia(wszystkieNowe), 1),
    kwantyle: piatka(wszystkieNowe, 1),
    /** Udział mieszkań do 30, 40, 50, 60, 75 m² i większych. */
    klasy: [...KLASY, Infinity].map((g, i) =>
      zaokr(wszystkieNowe.filter((m) => m <= g && m > (KLASY[i - 1] ?? 0)).length / wszystkieNowe.length),
    ),
    /** powiat: [liczba, średnia, 25%, mediana, 75%] */
    powiaty: mieszkania,
  },
  dom: {
    rzut: piatka(
      domy.map((d) => d[0]),
      0,
    ),
    szerokosc: piatka(
      domy.map((d) => d[1]),
      1,
    ),
    dlugosc: piatka(
      domy.map((d) => d[2]),
      1,
    ),
    zPowierzchnia: domyZPowierzchnia.length,
    /** Powierzchnia użytkowa / (rzut × kondygnacje) w domach piętrowych sprzedanych od 2019 r. */
    sprawnosc: piatka(nowePietrowe.map((d) => d.m2 / (d.pz * d.n))),
    /** Powierzchnia użytkowa nowych domów [m²]. */
    nowe: {
      sztuk: noweDomy.length,
      powierzchnia: piatka(
        noweDomy.map((d) => d.m2),
        0,
      ),
      rzut: piatka(
        noweDomy.map((d) => d.pz),
        0,
      ),
    },
    powiaty: Object.fromEntries(
      Object.entries(powDomow)
        .filter(([, v]) => v.length >= 40)
        .map(([p, v]) => [p, [v.length, ...[0.25, 0.5, 0.75].map((q) => Math.round(kwantyl(v, q)))]]),
    ),
  },
  /** Powierzchnia użytkowa / (rzut × kondygnacje) budynków użytkowych. */
  uzytkowe: Object.fromEntries(
    Object.entries(uzytkowe).map(([k, v]) => [k, { sztuk: v.length, sprawnosc: piatka(v) }]),
  ),
  hala: {
    sztuk: niemieszkalne.hala.length,
    szerokosc: piatka(
      niemieszkalne.hala.map((d) => d[0]),
      0,
    ),
    dlugosc: piatka(
      niemieszkalne.hala.map((d) => d[1]),
      0,
    ),
  },
  biuro: {
    sztuk: niemieszkalne.biuro.length,
    szerokosc: piatka(
      niemieszkalne.biuro.map((d) => d[0]),
      1,
    ),
    dlugosc: piatka(
      niemieszkalne.biuro.map((d) => d[1]),
      0,
    ),
    kondygnacje: piatka(
      niemieszkalne.biuro.map((d) => d[2]),
      0,
    ),
  },
  sklep: {
    sztuk: niemieszkalne.sklep.length,
    szerokosc: piatka(
      niemieszkalne.sklep.map((d) => d[0]),
      0,
    ),
    dlugosc: piatka(
      niemieszkalne.sklep.map((d) => d[1]),
      0,
    ),
  },
  /** Dni od wniosku do decyzji w ostatnich 3 latach: [liczba decyzji, mediana, 75%]. */
  pozwolenie: { blok: opisCzasu(czasy.blok), dom: opisCzasu(czasy.dom) },
};
writeFileSync(new URL('../src/engine/wzorce.json', import.meta.url), `${JSON.stringify(wynik)}\n`);

// Próbka do testu modelu: same wymiary, bez położenia i identyfikatorów.
mkdirSync(new URL('../test/dane/', import.meta.url), { recursive: true });
const co = Math.max(1, Math.floor(zProfilem.length / 3000));
writeFileSync(
  new URL('../test/dane/budynki.csv', import.meta.url),
  `${['kondygnacje;rzut;obwod;lokali;powierzchnia_lokali;rok']
    .concat(
      zProfilem
        .filter((_, i) => i % co === 0)
        .slice(0, 3000)
        .map((w) => [w.n, Math.round(w.pz), Math.round(w.obwod), w.lokali, Math.round(w.lokale), w.rok].join(';')),
    )
    .join('\n')}\n`,
);
const coDom = Math.max(1, Math.floor(nowePietrowe.length / 2000));
writeFileSync(
  new URL('../test/dane/domy.csv', import.meta.url),
  `${['kondygnacje;rzut;obwod;powierzchnia;rok']
    .concat(
      nowePietrowe
        .filter((_, i) => i % coDom === 0)
        .slice(0, 2000)
        .map((d) => [d.n, Math.round(d.pz), Math.round(d.obwod), Math.round(d.m2), d.rok].join(';')),
    )
    .join('\n')}\n`,
);
const { pozwolenie, mieszkanie, ...skrot } = wynik;
console.log(JSON.stringify(skrot, null, 1));
console.log(
  'mieszkanie',
  mieszkanie.srednia,
  mieszkanie.kwantyle,
  mieszkanie.klasy,
  'powiatów',
  Object.keys(mieszkanie.powiaty).length,
);
console.log(
  'pozwolenie',
  pozwolenie.blok.kraj,
  pozwolenie.dom.kraj,
  'powiatów',
  Object.keys(pozwolenie.blok.powiaty).length,
  'rekordów',
  rekordowPozwolen,
);
