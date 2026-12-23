/**
 * Składa stronę do strona/gotowa: podstawia liczby policzone z plików w repozytorium, rysuje miniatury i kroki,
 * dołącza widok 3D ze zbudowanej paczki. Bez sieci.
 *
 *   npm run strona
 *   npm run strona -- https://twoj-adres.pl/   (adres w linkach i podglądach)
 */
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { build } from 'esbuild';
import { type Blok, policzBlok, type TerenBloku } from '../nauka/bloki.js';
import { dxfKoncepcji } from '../src/cad/geodezja.js';
import type { Wariant } from '../src/engine/typy.js';
import { WZORCE } from '../src/engine/wzorce.js';
import { type Obszar, ramka } from '../src/geo/geometria.js';
import { aksonometria } from '../src/render/aksonometria.js';
import { svgNaPng } from '../src/render/png.js';
import { rysujRzut } from '../src/render/rzut.js';
import type { Scena } from '../src/render/scena.js';

const CEL = 'strona/gotowa';
const ADRES = `${(process.argv[2] ?? 'https://dzialkowiec.wisnia.dev').replace(/\/+$/, '')}/`;
const pl = (v: number, m = 0) =>
  v.toLocaleString('pl-PL', { maximumFractionDigits: m, useGrouping: 'always' }).replace(/\s/g, '\u00a0');
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
const znak = (v: number) =>
  `${Math.round(v * 100) === 0 ? '' : v < 0 ? '−' : '+'}${pl(Math.abs(Math.round(v * 100)))}%`;

const wyniki = (await readFile('nauka/porownanie.csv', 'utf8'))
  .trim()
  .split('\n')
  .slice(1)
  .map((l) => l.split(';'))
  .map((p) => ({
    dzialka: p[0] as string,
    rok: Number(p[1]),
    kondygnacje: Number(p[2]),
    pum: Number(p[6]),
    wynik: Number(p[7]),
    roznica: Number(p[7]) / Number(p[6]) - 1,
  }));
const kwantyl = (t: number[], q: number) => {
  const s = [...t].sort((a, b) => a - b);
  const i = q * (s.length - 1);
  return (s[Math.floor(i)] as number) + ((s[Math.ceil(i)] as number) - (s[Math.floor(i)] as number)) * (i % 1);
};

/** Przykłady w kolejności na stronie. Opis dostaje scenę, więc liczby nie mogą się rozjechać z modelem. */
const PRZYKLADY: { plik: string; nazwa: string; pod: string; opis: (s: Scena) => string }[] = [
  {
    plik: 'krakow-zakret',
    nazwa: 'Blok w zakręcie',
    pod: 'Kraków, z nałożonym prawdziwym',
    opis: (s) =>
      `Kraków, działka ${s.tytul}. Stoi tu blok, który ma ${pl(prawdziwe(s))} m² PUM. Narzędzie dostało samą działkę i limity, które ten blok wykorzystał. Policzyło ${pl(glowny(s))} m² i samo skręciło budynek wzdłuż granicy. Włącz <b>Co naprawdę stoi</b>, żeby nałożyć prawdziwy. Dzisiejszy plan, z 2019 r., dopuszcza tu już tylko 13 m wysokości, więc <a href="sprawdz.html#126102_9.0042.796">sprawdzenie tej działki</a> pokaże mniejszy budynek.`,
  },
  {
    plik: 'krakow-dwa-bloki',
    nazwa: 'Dwa bloki',
    pod: 'Kraków, z nałożonymi prawdziwymi',
    opis: (s) =>
      `Kraków, działka ${s.tytul}. Stoi: ${pl(prawdziwe(s))} m² PUM, narzędzie: ${pl(glowny(s))} m². Powierzchnia wyszła niemal ta sama, ustawienie budynku inne.`,
  },
  {
    plik: 'szeregowce',
    nazwa: 'Osiedle szeregowców',
    pod: 'Raszyn, 1,4 ha',
    opis: (s) =>
      `Raszyn, ${pl(s.powierzchnia)} m². ${s.warianty[0]?.mieszkania} domów w ${s.warianty[0]?.bryly.length} szeregach, każdy z dojazdem i dwoma miejscami. Limity przyjęte do przykładu: 30% zabudowy, 45% zieleni, 9,5 m.`,
  },
  {
    plik: 'dom-na-dwoch-dzialkach',
    nazwa: 'Dom na dwóch działkach',
    pod: 'Piaseczno, razem 1006 m²',
    opis: (s) =>
      `Dwie sąsiednie działki, szerokie na około 7 i 11 m. Na żadnej z osobna dom się nie mieści. Razem mieszczą dom o powierzchni ${pl(glowny(s))} m². Narzędzie przypomina wtedy o połączeniu ksiąg wieczystych.`,
  },
  {
    plik: 'biurowiec',
    nazwa: 'Biura',
    pod: 'Gdynia, 0,5 ha',
    opis: (s) =>
      `Gdynia, ${pl(s.powierzchnia)} m². Dwa biurowce, razem ${pl(glowny(s))} m² najmu i garaż na ${s.warianty[0]?.miejsca.podziemne} aut. Limity przyjęte do przykładu: intensywność 1,5, 16 m, 20% zieleni.`,
  },
  {
    plik: 'hala',
    nazwa: 'Hala z dokami',
    pod: 'okolice Wrocławia, 1,2 ha',
    opis: (s) =>
      `Hala ${pl(glowny(s))} m² z placem manewrowym dla ciężarówek, z zachowaniem 30 m od cudzych domów. Limity przyjęte do przykładu: 60% zabudowy, 15% zieleni, 15 m.`,
  },
];
const glowny = (s: Scena) => s.warianty[0]?.uzytkowa ?? 0;
const prawdziwe = (s: Scena) => wyniki.find((w) => w.dzialka === s.tytul)?.pum ?? 0;

await rm(CEL, { recursive: true, force: true });
for (const k of ['zasoby', 'przyklady', 'obrazy']) await mkdir(join(CEL, k), { recursive: true });

// Kroje jako osobne pliki: przeglądarka pobiera tylko potrzebne i trzyma je w pamięci.
const kroje = [
  ['barlow', 'Barlow', 400],
  ['barlow', 'Barlow', 500],
  ['barlow', 'Barlow', 600],
  ['barlow-condensed', 'Barlow Condensed', 500],
  ['barlow-condensed', 'Barlow Condensed', 600],
] as const;
const ZAKRES = {
  latin:
    'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212',
  'latin-ext': 'U+0100-02BA,U+1E00-1E9F,U+1EF2-1EFF,U+20A0-20AB,U+20AD-20C0',
};
let css = '';
for (const [rodzina, nazwa, waga] of kroje)
  for (const p of ['latin', 'latin-ext'] as const) {
    const plik = `${rodzina}-${p}-${waga}-normal.woff2`;
    await cp(`node_modules/@fontsource/${rodzina}/files/${plik}`, join(CEL, 'zasoby', plik));
    css += `@font-face{font-family:"${nazwa}";font-weight:${waga};font-display:swap;src:url(${plik}) format("woff2");unicode-range:${ZAKRES[p]}}\n`;
  }
await writeFile(join(CEL, 'zasoby/kroje.css'), css);

// Widok 3D: ten sam, który pokazuje rozmowa, rozdzielony na pliki wspólne dla wszystkich przykładów.
const widok = await readFile('dist/zasoby/widok.html', 'utf8');
const style = widok.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? '';
const skrypt = widok.match(/<script>\/\*SCENA\*\/<\/script>\s*<script>([\s\S]*)<\/script>/)?.[1] ?? '';
if (!style || !skrypt) throw new Error('zmienił się szablon widoku 3D');
await writeFile(join(CEL, 'zasoby/widok.css'), style.replace(/@font-face\{[^}]*\}/g, ''));
await writeFile(join(CEL, 'zasoby/widok.js'), skrypt.replaceAll('<\\/script', '</script'));

const sceny = new Map<string, Scena>();
for (const p of PRZYKLADY) {
  const s = JSON.parse(await readFile(`strona/przyklady/${p.plik}.json`, 'utf8')) as Scena;
  sceny.set(p.plik, s);
  const dane = JSON.stringify(s).replaceAll('<', '\\u003c');
  await writeFile(
    join(CEL, 'przyklady', `${p.plik}.html`),
    `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${esc(p.nazwa)} – model 3D, Działkowiec</title>
<link rel="icon" href="../ikona.svg" type="image/svg+xml"><link rel="stylesheet" href="../zasoby/kroje.css"><link rel="stylesheet" href="../zasoby/widok.css"></head>
<body><main id="arkusz" class="arkusz" aria-busy="true"><p id="stan" class="stan" role="status">Rysuję koncepcję…</p></main>
<script>window.__SCENA__=${dane}</script><script src="../zasoby/widok.js"></script></body></html>
`,
  );
  await writeFile(join(CEL, 'przyklady', `${p.plik}.dxf`), dxfKoncepcji(s));
  await writeFile(join(CEL, 'obrazy', `${p.plik}.svg`), aksonometria(s, 0, { szerokosc: 320, margines: 4 }));
}
// Ten sam widok bez sceny: strona „Sprawdź działkę” podaje mu wynik po każdym przeliczeniu.
await writeFile(
  join(CEL, 'podglad.html'),
  `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="robots" content="noindex"><title>Model 3D działki</title>
<link rel="stylesheet" href="zasoby/kroje.css"><link rel="stylesheet" href="zasoby/widok.css"></head>
<body><main id="arkusz" class="arkusz" aria-busy="true"><p id="stan" class="stan" role="status">Czekam na dane działki…</p></main>
<script>window.__OSADZONY__=true</script><script src="zasoby/widok.js"></script></body></html>
`,
);
const pierwszy = PRZYKLADY[0] as (typeof PRZYKLADY)[number];

const karty = PRZYKLADY.map((p, i) => {
  const o = esc(p.opis(sceny.get(p.plik) as Scena));
  return `<button class="karta" role="tab" aria-selected="${i === 0}" data-przyklad="${p.plik}" data-opis="${o}"><img src="obrazy/${p.plik}.svg" alt="" loading="lazy"><span>${esc(p.nazwa)}<small>${esc(p.pod)}</small></span></button>`;
}).join('');

/** Słupki co 10 punktów procentowych; środkowy to najwyżej 5% w obie strony. */
function histogram(): string {
  const [W, lewy, dol, gora] = [1000, 38, 280, 44];
  const nr = wyniki.map((w) => Math.round(w.roznica * 10));
  const [od, doo] = [Math.min(...nr), Math.max(...nr)];
  const ile = Array.from({ length: doo - od + 1 }, (_, i) => nr.filter((n) => n === od + i).length);
  const maks = Math.max(...ile);
  const krok = (W - lewy) / ile.length;
  const Y = (v: number) => dol - (v / maks) * (dol - gora - 20);
  const c: string[] = [];
  for (let v = 10; v < maks; v += 10)
    c.push(
      `<path d="M${lewy} ${Y(v)}H${W}"/><text class="skala" x="${lewy - 8}" y="${Y(v) + 5}" text-anchor="end">${v}</text>`,
    );
  for (const [i, n] of ile.entries()) {
    const x = lewy + i * krok;
    const p = (od + i) * 10;
    const zakres = `od ${znak((p - 5) / 100)} do ${znak((p + 5) / 100)}`;
    c.push(
      `<g tabindex="0" role="img" aria-label="${n} działek, różnica ${zakres}" data-opis="${n} ${n === 1 ? 'działka' : 'działek'}: różnica ${zakres}"><rect class="pole" x="${x}" y="${gora}" width="${krok}" height="${dol - gora}"/>${n ? `<rect class="slupek" x="${x + 2}" y="${Y(n).toFixed(1)}" width="${(krok - 4).toFixed(1)}" height="${(dol - Y(n)).toFixed(1)}"/><text class="ile" x="${x + krok / 2}" y="${Y(n) - 8}" text-anchor="middle">${n}</text>` : ''}<text x="${x + krok / 2}" y="${dol + 30}" text-anchor="middle">${znak(p / 100)}</text></g>`,
    );
  }
  c.push(
    `<path class="os" d="M${lewy} ${dol}H${W}"/>`,
    `<text x="${lewy}" y="26">policzone mniej, niż stoi</text><text x="${W}" y="26" text-anchor="end">policzone więcej, niż stoi</text>`,
  );
  return `<svg viewBox="0 0 ${W} ${dol + 38}" role="group" aria-label="Rozkład różnic">${c.join('')}</svg>`;
}

const bledy = wyniki.map((w) => Math.abs(w.roznica));
const udzial = (m: number) => `${pl((100 * bledy.filter((b) => b <= m).length) / bledy.length)}%`;
const liczba = (n: string, v: string) => `<div><dt>${n}</dt><dd>${v}</dd></div>`;
const liczby = [
  liczba('typowa różnica: połowa działek ma mniejszą', `${pl(100 * kwantyl(bledy, 0.5), 1)}%`),
  liczba('działek różni się najwyżej o 10%', udzial(0.1)),
  liczba('działek różni się najwyżej o 20%', udzial(0.2)),
  liczba('największa pomyłka w górę', znak(Math.max(...wyniki.map((w) => w.roznica)))),
  liczba('największa pomyłka w dół', znak(Math.min(...wyniki.map((w) => w.roznica)))),
].join('');
const tabela = `<table><thead><tr><th>Działka</th><th>Rok sprzedaży</th><th>Kondygnacje</th><th>Stoi, m² PUM</th><th>Policzone, m² PUM</th><th>Różnica</th></tr></thead><tbody>${[
  ...wyniki,
]
  .sort((a, b) => a.roznica - b.roznica)
  .map(
    (w) =>
      `<tr><td>${esc(w.dzialka)}</td><td>${w.rok}</td><td>${w.kondygnacje}</td><td>${pl(w.pum)}</td><td>${pl(w.wynik)}</td><td>${znak(w.roznica)}</td></tr>`,
  )
  .join('')}</tbody></table>`;

/** Ta sama działka narysowana po każdym kroku obliczeń. */
async function kroki(): Promise<string> {
  const p = (JSON.parse(await readFile('nauka/przyklad.json', 'utf8')) as { blok: Blok; teren: TerenBloku }[]).find(
    (x) => x.blok.dzialka === sceny.get(pierwszy.plik)?.tytul,
  );
  const r = p && policzBlok(p.blok, p.teren);
  if (!r || 'odpada' in r) throw new Error('brak danych do kroków');
  const w = r.wynik.warianty[0] as Wariant;
  const puste = { parkingi: [], dojazdy: [], dojscia: [], drzewa: [] };
  const b = ramka(r.dzialka.obrys.flat());
  const m = 4;
  const okno = { minX: b.minX - m, maxX: b.maxX + m, minY: b.minY - m, maxY: b.maxY + m };
  const szerokosc = 260;
  const o = { okno, szerokosc, legenda: false, podpisy: false };
  const obszar: Obszar = r.wynik.obszarZabudowy;
  const skala = szerokosc / (okno.maxX - okno.minX);
  const slonce = (w.slonce?.punkty ?? [])
    .map((q) => {
      const [x, y] = [(q.x - okno.minX) * skala, (okno.maxY - q.y) * skala];
      return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="4" fill="${q.godziny >= (w.slonce?.wymaganeGodziny ?? 3) ? '#e09b1a' : '#56616a'}"/>`;
    })
    .join('');
  const nadziemia = { ...w, teren: puste };
  const { powierzchnie: q } = w;
  const wys = Math.round((okno.maxY - okno.minY) * skala);
  const czesci: [string, number, string][] = [
    ['ściany zewn.', q.scianyZewnetrzne, '#8b949b'],
    ['klatki, windy', q.komunikacja + q.pomocnicze, '#aab2b8'],
    ['ściany wewn.', q.przegrody, '#c9d0d6'],
    ['PUM', q.pum, '#c0192a'],
  ];
  let y = 16;
  const slupek = czesci
    .map(([n, v, k]) => {
      const h = (v / q.calkowita) * (wys - 32);
      const t = `<rect x="22" y="${y.toFixed(1)}" width="86" height="${(h - 2).toFixed(1)}" fill="${k}"/><text x="118" y="${(y + h / 2 + 5).toFixed(1)}" font-size="${n === 'PUM' ? 19 : 14}" font-weight="${n === 'PUM' ? 600 : 400}" font-family="Barlow, sans-serif" fill="#15191c">${n}${n === 'PUM' ? ` ${pl(v)} m²` : ''}</text>`;
      y += h;
      return t;
    })
    .join('');
  const lista: [string, string, string][] = [
    [
      'Działka',
      'Granice z ewidencji, sąsiedzi, ulica, zagrożenia i plan.',
      rysujRzut(r.dzialka, { ...o, wariant: { ...nadziemia, bryly: [] } }),
    ],
    [
      'Miejsce na budynek',
      'Odległości od każdego boku. Czerwona linia: dalej stanąć nie wolno.',
      rysujRzut(r.dzialka, { ...o, wariant: { ...nadziemia, bryly: [] }, obszarZabudowy: obszar }),
    ],
    [
      'Budynek',
      'Układ, który najlepiej wykorzystuje miejsce i limity planu.',
      rysujRzut(r.dzialka, { ...o, wariant: nadziemia, obszarZabudowy: obszar }),
    ],
    [
      'Garaż i teren',
      'Parking, dojście, zieleń. Gdy coś się nie mieści, budynek maleje.',
      rysujRzut(r.dzialka, { ...o, wariant: w }),
    ],
    [
      'Słońce',
      'Żółte okna mają trzy godziny słońca w równonoc, szare nie.',
      rysujRzut(r.dzialka, { ...o, wariant: nadziemia }).replace(/<\/svg>\s*$/, `${slonce}</svg>`),
    ],
    [
      'PUM',
      'Od wszystkich pięter odchodzą ściany i klatki. Reszta to mieszkania.',
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${szerokosc} ${wys}">${slupek}</svg>`,
    ],
  ];
  const wynik: string[] = [];
  for (const [i, [nazwa, tekst, svg]] of lista.entries()) {
    // Ostatni rysunek to wykres z opisami, więc wchodzi wprost do strony i dostaje jej krój pisma.
    const wprost = i === lista.length - 1;
    if (!wprost) await writeFile(join(CEL, 'obrazy', `krok-${i + 1}.svg`), svg);
    const rysunek = wprost
      ? svg.replace('<svg ', '<svg aria-hidden="true" ')
      : `<img src="obrazy/krok-${i + 1}.svg" alt="" width="${szerokosc}" height="${wys}" loading="lazy">`;
    wynik.push(`<li>${rysunek}<b>${nazwa}</b>${tekst}</li>`);
  }
  return wynik.join('');
}

const z = WZORCE.zrodla;
const nauka = [
  liczba('transakcji z Rejestru Cen Nieruchomości', pl(z.transakcje)),
  liczba('obrysów budynków', pl(z.budynki)),
  liczba('decyzji o pozwoleniu na budowę', pl(z.decyzje)),
  liczba('bloków, w których znamy niemal każde mieszkanie', pl(z.budynkiWProbie)),
].join('');

const podstaw: Record<string, string> = {
  ADRES,
  DZIALEK: String(wyniki.length),
  KARTY: karty,
  PIERWSZY: pierwszy.plik,
  PIERWSZY_OPIS: pierwszy.opis(sceny.get(pierwszy.plik) as Scena),
  LICZBY: liczby,
  HISTOGRAM: histogram(),
  TABELA: tabela,
  KROKI: await kroki(),
  NAUKA: nauka,
};
for (const plik of ['index.html', 'sprawdz.html', 'cad.html']) {
  const strona = (await readFile(`strona/${plik}`, 'utf8')).replace(/\{\{(\w+)\}\}/g, (_, k: string) => {
    if (!(k in podstaw)) throw new Error(`nieznane pole ${k}`);
    return podstaw[k] as string;
  });
  await writeFile(join(CEL, plik), strona);
}
for (const p of ['strona.css', 'ikona.svg']) await cp(join('strona', p), join(CEL, p));
await cp('przyklad.pdf', join(CEL, 'przyklad.pdf'));
// Pliki zaczynające się od podkreślenia i bez przetwarzania przez Jekylla.
await writeFile(join(CEL, '.nojekyll'), '');

await build({
  entryPoints: {
    strona: 'strona/strona.ts',
    cad: 'strona/cad.ts',
    sprawdz: 'strona/sprawdz.ts',
    licz: 'strona/licz.worker.ts',
  },
  outdir: CEL,
  // Konfiguracja ze zmiennych środowiskowych ma sens tylko na serwerze; w przeglądarce zostają wartości domyślne.
  define: { 'process.env': '{}' },
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  logLevel: 'warning',
});

/** Obrazek do podglądu linku: tytuł i ten sam budynek, który jest pierwszym przykładem. */
const rysunek = aksonometria(sceny.get(pierwszy.plik) as Scena, 0, {
  szerokosc: 1120,
  margines: 5,
  azymut: 285,
  pochylenie: 32,
});
const [, rw, rh] = (rysunek.match(/viewBox="0 0 ([\d.]+) ([\d.]+)"/) ?? []).map(Number) as [number, number, number];
const karta = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630"><rect width="1200" height="630" fill="#fff"/><rect x="20" y="20" width="1160" height="590" fill="none" stroke="#15191c" stroke-width="3"/><text x="60" y="112" font-family="Barlow" font-weight="600" font-size="58" fill="#15191c">Co da się zbudować na tej działce?</text><text x="60" y="162" font-family="Barlow" font-size="29" fill="#56616a">Plan, zagrożenia, PUM i 3D w rozmowie z Claude, ChatGPT albo Gemini. Za darmo.</text>${rysunek.replace(/<svg [^>]*>/, `<svg x="40" y="${600 - (1120 * rh) / rw}" width="1120" height="${(1120 * rh) / rw}" viewBox="0 0 ${rw} ${rh}">`)}</svg>`;
await writeFile(join(CEL, 'obrazy/karta.png'), await svgNaPng(karta, 1200));
console.log(`Strona gotowa: ${CEL} (${PRZYKLADY.length} przykładów, ${wyniki.length} działek)`);
