import type { Analiza } from '../analiza.js';
import type { StanPlanistyczny } from '../data/plany.js';
import type { Transakcja } from '../data/transakcje.js';
import { POZA_ZASIEGIEM, type Zagrozenie } from '../data/zagrozenia.js';
import { czyDomy, RODZAJE } from '../engine/rodzaje.js';
import type { Wariant } from '../engine/typy.js';
import { AKTY, STAN_PRAWNY } from '../law/zrodla.js';
import { opisPlanu, proc, ZASTRZEZENIE } from '../tools/tekst.js';
import { WERSJA } from '../zasoby.js';

export interface DaneRaportu {
  a: Analiza;
  plan: StanPlanistyczny;
  zagrozenia: Zagrozenie[];
  transakcje: Transakcja[];
  odDaty: string;
  rzuty: string[];
  /** Obraz rysunku planu jako data URI. */
  rysunekPlanu?: string;
  wniosek?: string;
  czcionki: string;
}

/** W druku tysiące oddzielamy twardą spacją także w liczbach czterocyfrowych. */
const pl = (v: number, m = 0) => v.toLocaleString('pl-PL', { maximumFractionDigits: m, useGrouping: 'always' });
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);
/** Tekst z linkami: adresy z rejestrów stają się odnośnikami. */
const zLinkami = (s: string) => esc(s).replace(/https?:\/\/[^\s)<]+/g, (u) => `<a href="${u}">${u}</a>`);
const ZNAK = {
  stop: ['stop', 'STOP'],
  uwaga: ['uwaga', 'Uwaga'],
  'brak danych': ['brak', 'Brak danych'],
  ok: ['ok', 'Czysto'],
} as const;

const STYL = `
:root{--tusz:#15191c;--szary:#56616a;--linia:#c9d0d6;--czerwien:#c0192a;--zielen:#35702a;--bursztyn:#8f5600}
*{box-sizing:border-box}
body{margin:0;background:#e9edf0;color:var(--tusz);font:400 15.5px/1.5 Barlow,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
main{max-width:940px;margin:24px auto;background:#fff;border:1px solid var(--tusz);padding:0}
section{padding:22px 34px 24px;border-top:1px solid var(--tusz)}
h1{font:600 34px/1.1 "Barlow Condensed",Barlow,sans-serif;margin:0 0 4px;overflow-wrap:anywhere}
h2{font:600 23px/1.2 "Barlow Condensed",Barlow,sans-serif;margin:0 0 12px}
h3{font-size:15.5px;font-weight:600;margin:18px 0 6px}
p{margin:0 0 10px;max-width:72ch}
a{color:inherit}
.czolo{padding:28px 34px 22px;display:grid;grid-template-columns:1fr auto;gap:8px 30px;align-items:end}
.czolo p{color:var(--szary);margin:0}
.uwaga-ai{grid-column:1/-1;border:1.5px solid var(--czerwien);padding:9px 14px;font-weight:500;max-width:none!important;color:var(--tusz)!important}
.tabelka{display:grid;grid-template-columns:repeat(6,1fr);border-top:1px solid var(--tusz);margin:0}
.tabelka div{padding:10px 14px;border-left:1px solid var(--linia)}.tabelka div:first-child{border-left:0;padding-left:34px}
.tabelka dt{font-size:13px;color:var(--szary)}.tabelka dd{margin:0;font:600 26px/1.15 "Barlow Condensed",Barlow,sans-serif}
table{border-collapse:collapse;width:100%;font-size:14.5px}
th,td{text-align:left;vertical-align:top;padding:6px 12px 6px 0;border-top:1px solid var(--linia)}
thead th{border-top:0;border-bottom:1px solid var(--tusz);font-weight:600}
td.l,th.l{text-align:right}
.stop,.uwaga,.brak,.ok{font-weight:600;white-space:nowrap}.stop{color:var(--czerwien)}.uwaga{color:var(--bursztyn)}.ok{color:var(--zielen)}.brak{color:var(--szary)}
figure{margin:0 0 18px}figure svg,figure img{display:block;width:100%;height:auto;border:1px solid var(--linia)}
figcaption{font-size:14px;color:var(--szary);padding-top:6px}
.dwie{display:grid;grid-template-columns:1fr 1fr;gap:20px}
ul,ol{margin:0 0 10px;padding-left:20px}li{margin:3px 0}
.kwadraty{list-style:none;padding:0}.kwadraty li{padding-left:26px;position:relative;margin:7px 0}
.kwadraty li::before{content:"";position:absolute;left:0;top:4px;width:13px;height:13px;border:1.4px solid var(--tusz)}
small{color:var(--szary);font-size:13.5px}
@media(max-width:700px){main{margin:0;border:0}section,.czolo{padding-inline:16px}.czolo{grid-template-columns:1fr}.tabelka{grid-template-columns:repeat(2,1fr)}.tabelka div{padding-left:16px!important;border-top:1px solid var(--linia)}.dwie{grid-template-columns:1fr}.szeroka{overflow-x:auto}}
@media print{@page{size:A4;margin:13mm}body{background:#fff;font-size:10.5pt}main{border:0;margin:0;max-width:none}section{break-inside:auto;padding-inline:0}.czolo{padding-inline:0}figure,tr,h2,h3{break-inside:avoid}h2,h3{break-after:avoid}.tabelka div:first-child{padding-left:0}}
`;

export function raport(d: DaneRaportu): string {
  const { a, plan, zagrozenia } = d;
  const c = a.wynik;
  const t = a.teren;
  const w = c.warianty[0];
  const e = t.ewid[0];
  const id = t.nazwa;
  const rodzaj = RODZAJE[c.zabudowa];
  const domy = czyDomy(c.zabudowa);
  const glowna = (x: Wariant) => (rodzaj.mieszkalny ? x.powierzchnie.pum : x.powierzchnie.uslugi);
  const data = new Date().toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' });
  const problemy = zagrozenia.filter((z) => z.poziom !== 'ok');
  const czyste = zagrozenia.filter((z) => z.poziom === 'ok');

  const kafle: [string, string][] = w
    ? [
        [rodzaj.skrot, `${pl(glowna(w))} m²`],
        rodzaj.mieszkalny
          ? [domy ? 'Domy' : 'Mieszkania', `${domy ? '' : 'ok. '}${w.mieszkania}`]
          : ['Budynki', String(w.bryly.length)],
        ['Kondygnacje', String(w.bryly[0]?.kondygnacje ?? 0)],
        ['Miejsca postojowe', String(w.stanowiska.podziemne || w.stanowiska.naziemne)],
        ['Zieleń', proc(w.zielen)],
        ['Intensywność', pl(w.intensywnosc, 2)],
      ]
    : [];

  const wiersz = (n: string, f: (x: Wariant) => string) =>
    `<tr><th scope="row">${n}</th>${c.warianty.map((x) => `<td class="l">${esc(f(x))}</td>`).join('')}</tr>`;
  const kontrole = w ? w.kontrole : [];
  const znakKontroli = { niespełnione: 'stop', uwaga: 'uwaga', spełnione: 'ok' } as const;

  return `<!doctype html>
<html lang="pl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Analiza działki ${esc(id)}</title><style>${d.czcionki}${STYL}</style></head><body><main>
<header class="czolo"><div><h1>Działka ${esc(id)}</h1><p>${e ? esc(`${e.gmina}, obręb ${e.obreb}, powiat ${e.powiat}, woj. ${e.wojewodztwo}`) : ''}. Powierzchnia ${pl(c.dzialka.powierzchnia)} m²</p></div><p>${data}<br>Analiza ${a.id}</p>
<p class="uwaga-ai">${esc(ZASTRZEZENIE)} To wstępna koncepcja, a nie projekt ani opinia prawna.</p></header>
${kafle.length ? `<dl class="tabelka">${kafle.map(([n, v]) => `<div><dt>${n}</dt><dd>${v}</dd></div>`).join('')}</dl>` : ''}
${
  d.wniosek
    ? `<section><h2>Wniosek</h2>${d.wniosek
        .split(/\n+/)
        .map((x) => `<p>${esc(x)}</p>`)
        .join('')}<small>Napisany przez asystenta AI na podstawie danych z tego raportu.</small></section>`
    : ''
}
<section><h2>Co wolno tu zbudować</h2>${opisPlanu(plan)
    .split('\n')
    .map((x) => `<p>${zLinkami(x)}</p>`)
    .join('')}
${d.rysunekPlanu ? `<figure><img src="${d.rysunekPlanu}" alt="Rysunek planu z obrysem działki"><figcaption>Rysunek planu z krajowej integracji GUGiK. Działka w czerwonym obrysie, północ u góry.</figcaption></figure>` : ''}
<h3>Limity przyjęte do obliczeń</h3><table><tbody>${c.parametry.map((p) => `<tr><th scope="row">${esc(p.nazwa)}</th><td>${esc(p.tekst)}</td><td><small>${p.pochodzenie}</small></td></tr>`).join('')}</tbody></table>${a.zrodloLimitow ? `<p><small>Źródło limitów: ${esc(a.zrodloLimitow)}</small></p>` : ''}
${c.uwagi.length ? `<ul>${c.uwagi.map((u) => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}</section>
${
  w
    ? `<section><h2>Koncepcja: ${esc(w.nazwa.toLowerCase())}</h2><figure>${d.rzuty[0] ?? ''}<figcaption>Układ liczony, nie rysowany ręcznie: zachowuje odległości z warunków technicznych, a miejsca postojowe, plac zabaw i dojazd są rozmieszczone na terenie. Model 3D jest w pliku model-3d.html.</figcaption></figure>
<p>Więcej nie da się zbudować, bo ogranicza to ${esc(w.ogranicza)}.</p>
${c.dzwignie.length ? `<h3>Co dałoby więcej powierzchni</h3><table><tbody>${c.dzwignie.map((x) => `<tr><td>${esc(x.zmiana)}</td><td class="l">+${pl(x.pum)} m²</td></tr>`).join('')}</tbody></table>` : ''}
<h3>Porównanie wariantów</h3><div class="szeroka"><table><thead><tr><th></th>${c.warianty.map((x) => `<th class="l">${esc(x.nazwa)}</th>`).join('')}</tr></thead><tbody>
${wiersz(rodzaj.skrot, (x) => `${pl(glowna(x))} m²`)}${rodzaj.mieszkalny ? wiersz(domy ? 'Domy' : 'Mieszkania', (x) => String(x.mieszkania)) : ''}${wiersz('Budynki × kondygnacje', (x) => `${x.bryly.length} × ${x.bryly[0]?.kondygnacje}`)}${wiersz('Powierzchnia całkowita', (x) => `${pl(x.powierzchnie.calkowita)} m²`)}${wiersz('Powierzchnia zabudowy', (x) => `${pl(x.powierzchnie.zabudowy)} m² (${proc(x.udzialZabudowy)})`)}${wiersz('Zieleń', (x) => proc(x.zielen))}${wiersz('Miejsca postojowe', (x) => (x.stanowiska.podziemne ? `${x.stanowiska.podziemne} w garażu` : `${x.stanowiska.naziemne} na terenie`))}${wiersz('Ogranicza', (x) => x.ogranicza)}
</tbody></table></div>
${
  d.rzuty.length > 1
    ? `<h3>Pozostałe warianty</h3><div class="dwie">${d.rzuty
        .slice(1)
        .map((r, i) => `<figure>${r}<figcaption>${esc(c.warianty[i + 1]?.nazwa ?? '')}</figcaption></figure>`)
        .join('')}</div>`
    : ''
}
<h3>Z czego bierze się PUM</h3><table><tbody>
<tr><td>Powierzchnia całkowita nadziemna, po obrysie</td><td class="l">${pl(w.powierzchnie.calkowita)} m²</td></tr>
<tr><td>minus ściany zewnętrzne</td><td class="l">−${pl(w.powierzchnie.scianyZewnetrzne)} m²</td></tr>
<tr><td>minus ${domy ? 'schody' : 'klatki, windy i wejścia'}</td><td class="l">−${pl(w.powierzchnie.komunikacja)} m²</td></tr>
${w.powierzchnie.pomocnicze ? `<tr><td>minus rowerownia i pomieszczenia techniczne</td><td class="l">−${pl(w.powierzchnie.pomocnicze)} m²</td></tr>` : ''}
<tr><td>minus ściany wewnętrzne i szachty</td><td class="l">−${pl(w.powierzchnie.przegrody)} m²</td></tr>${w.powierzchnie.uslugi && rodzaj.mieszkalny ? `<tr><td>minus lokale usługowe na parterze</td><td class="l">−${pl(w.powierzchnie.uslugi)} m²</td></tr>` : ''}
<tr><th>${rodzaj.skrot}</th><th class="l">${pl(glowna(w))} m²</th></tr></tbody></table>
<h3>Sprawdzone przepisy</h3><table><tbody>${kontrole.map((k) => `<tr><td class="${znakKontroli[k.status]}">${k.status}</td><td>${esc(k.nazwa)}</td><td>${esc(k.opis)}</td><td><small>${esc(k.podstawa)}</small></td></tr>`).join('')}</tbody></table></section>`
    : ''
}
<section><h2>Zagrożenia</h2>${
    problemy.length
      ? `<div class="szeroka"><table><thead><tr><th>Ocena</th><th>Temat</th><th>Co wiadomo i co z tego wynika</th></tr></thead><tbody>${problemy
          .map(
            (z) =>
              `<tr><td class="${ZNAK[z.poziom][0]}">${ZNAK[z.poziom][1]}</td><td>${esc(z.nazwa)}</td><td>${esc(z.fakt)}${z.skutek ? `. ${esc(z.skutek.charAt(0).toUpperCase() + z.skutek.slice(1))}` : ''}${z.zrob ? `<br><strong>Zrób:</strong> ${esc(z.zrob)}` : ''}${z.zrodlo ? `<br><small>${esc(z.zrodlo)}</small>` : ''}</td></tr>`,
          )
          .join('')}</tbody></table></div>`
      : ''
  }
${czyste.length ? `<h3>Sprawdzone, bez uwag</h3><ul>${czyste.map((z) => `<li>${esc(z.nazwa)}: ${esc(z.fakt)} <small>(${esc(z.zrodlo)})</small></li>`).join('')}</ul>` : ''}</section>
<section><h2>Zanim podpiszesz umowę</h2><ul class="kwadraty">${[
    ...problemy.filter((z) => z.zrob).map((z) => `${z.nazwa}: ${z.zrob}`),
    ...POZA_ZASIEGIEM.map((x) => `Sprawdź samodzielnie: ${x}`),
    'W umowie przedwstępnej zapisz warunek: uzyskanie decyzji lub zaświadczenia, od którego zależy budowa',
  ]
    .map((x) => `<li>${esc(x)}</li>`)
    .join('')}</ul></section>
${
  d.transakcje.length
    ? `<section><h2>Transakcje w okolicy</h2><p>Surowe ceny z aktów notarialnych od ${d.odDaty} (Rejestr Cen Nieruchomości). Raport nie zawiera wyceny: działki różnią się planem, kształtem i uzbrojeniem.</p><div class="szeroka"><table><thead><tr><th>Data</th><th class="l">m²</th><th class="l">Cena</th><th class="l">zł/m²</th><th class="l">Odległość</th><th>Opis</th></tr></thead><tbody>${d.transakcje
        .slice(0, 15)
        .map(
          (x) =>
            `<tr><td>${x.data}</td><td class="l">${pl(x.powierzchnia, 1)}</td><td class="l">${pl(x.cena)} zł</td><td class="l">${pl(x.zaMetr)}</td><td class="l">${x.odleglosc} m</td><td>${esc(x.opis)}</td></tr>`,
        )
        .join('')}</tbody></table></div></section>`
    : ''
}
<section><h2>Podstawy i źródła</h2><p>Stan prawny sprawdzony ${new Date(STAN_PRAWNY).toLocaleDateString('pl-PL', { day: 'numeric', month: 'long', year: 'numeric' })}.</p><ul>${Object.values(
    AKTY,
  )
    .map((x) => `<li><a href="${x.url}">${esc(x.dziennik)}</a>, ${esc(x.tytul)}</li>`)
    .join('')}</ul>
<p>Dane: Główny Urząd Geodezji i Kartografii, Rejestr Urbanistyczny, Wody Polskie, Państwowy Instytut Geologiczny, Generalna Dyrekcja Ochrony Środowiska, Narodowy Instytut Dziedzictwa, © współtwórcy OpenStreetMap (ODbL).</p>
<p><small>Działkowiec MCP ${WERSJA}, otwarte oprogramowanie na licencji MIT. ${esc(ZASTRZEZENIE)}</small></p></section>
</main></body></html>`;
}
