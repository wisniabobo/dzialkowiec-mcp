/**
 * Transakcje lokali z Rejestru Cen Nieruchomości (usługa WFS GUGiK), cały kraj.
 * Zapisuje wyłącznie identyfikator lokalu, funkcję, izby, kondygnację, powierzchnie, rok i rynek.
 * Nazwisk notariuszy, adresów, numerów aktów i cen nie zapisuje.
 *
 *   node nauka/1-lokale.mjs <katalog-danych> [ile-naraz]
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { gotowy, POWIATY, pobierz, pula, zapis } from './wspolne.mjs';

const KATALOG = join(process.argv[2] ?? 'dane-nauka', 'lokale');
const NARAZ = Number(process.argv[3] ?? 4);
const STRONA = 5000;
const POLA =
  'LOK_ID_LOKALU,LOK_FUNKCJA,LOK_LICZBA_IZB,LOK_NR_KOND,LOK_POW_UZYT,LOK_POW_PRZYN,DOK_DATA,TRAN_RODZAJ_RYNKU';
mkdirSync(KATALOG, { recursive: true });

const pole = (t, nazwa) => t.match(new RegExp(`<ms:${nazwa}[^>]*>([^<]*)`))?.[1]?.trim() ?? '';
// Usługa po cichu pomija rekordy bez geometrii, więc strona złożona z samych takich wygląda jak koniec danych.
// Prostokąt obejmujący cały kraj odrzuca je już w bazie.
const POLSKA =
  '<fes:BBOX><fes:ValueReference>GEOMETRIA</fes:ValueReference><gml:Envelope xmlns:gml="http://www.opengis.net/gml/3.2" srsName="urn:ogc:def:crs:EPSG::2180"><gml:lowerCorner>100000 100000</gml:lowerCorner><gml:upperCorner>900000 950000</gml:upperCorner></gml:Envelope></fes:BBOX>';
const adres = (powiat, odGid, doGid, reszta) => {
  const filtr = `<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0"><fes:And><fes:PropertyIsEqualTo><fes:ValueReference>TERYT</fes:ValueReference><fes:Literal>${powiat}</fes:Literal></fes:PropertyIsEqualTo><fes:PropertyIsGreaterThan><fes:ValueReference>gid</fes:ValueReference><fes:Literal>${odGid}</fes:Literal></fes:PropertyIsGreaterThan><fes:PropertyIsLessThan><fes:ValueReference>gid</fes:ValueReference><fes:Literal>${doGid}</fes:Literal></fes:PropertyIsLessThan>${POLSKA}</fes:And></fes:Filter>`;
  return `https://mapy.geoportal.gov.pl/wss/service/rcn?${new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'ms:lokale',
    FILTER: filtr,
    ...reszta,
  })}`;
};
const strona = { COUNT: STRONA, SORTBY: 'gid ASC', PROPERTYNAME: POLA };
// Usługa sortuje gid jak tekst („21155738” przed „595183”), więc idziemy osobno po liczbach o tej samej długości.
const ZAKRESY = [
  [0, 1e6],
  [1e6 - 1, 1e7],
  [1e7 - 1, 1e8],
  [1e8 - 1, 1e9],
];
const wierszyW = (plik) => gunzipSync(readFileSync(plik)).toString('utf8').split('\n').length - 1;
const policzone = async (powiat, od, doo) =>
  Number(
    (await pobierz(adres(powiat, od, doo, { RESULTTYPE: 'hits' })))?.toString('utf8').match(/numberMatched="(\d+)"/)?.[1] ??
      0,
  );

let razem = 0;
await pula(POWIATY, NARAZ, async (powiat) => {
  const cel = join(KATALOG, `${powiat}.tsv.gz`);
  const spodziewane = await policzone(powiat, 0, 1e9);
  if (!spodziewane) return;
  if (gotowy(cel) && wierszyW(cel) >= spodziewane * 0.99) {
    razem += wierszyW(cel);
    return;
  }
  const plik = zapis(cel);
  let ile = 0;
  for (const [od, doo] of ZAKRESY) {
    const wZakresie = await policzone(powiat, od, doo);
    let gid = od;
    let pobrane = 0;
    for (let puste = 0; pobrane < wZakresie && puste < 4; ) {
      const xml = (await pobierz(adres(powiat, gid, doo, strona)))?.toString('utf8') ?? '';
      const rekordy = xml.split('<wfs:member>').slice(1);
      if (!rekordy.length) puste++;
      for (const r of rekordy) {
        const nr = Number(pole(r, 'gid'));
        if (nr > gid) gid = nr;
        const rynek = pole(r, 'TRAN_RODZAJ_RYNKU');
        plik.wiersz([
          pole(r, 'LOK_ID_LOKALU'),
          pole(r, 'LOK_FUNKCJA'),
          pole(r, 'LOK_LICZBA_IZB'),
          pole(r, 'LOK_NR_KOND'),
          pole(r, 'LOK_POW_UZYT'),
          pole(r, 'LOK_POW_PRZYN'),
          r.match(/<ms:DOK_DATA[^>]*><gml:timePosition>(\d{4})/)?.[1] ?? '',
          rynek === 'rynekPierwotny' ? 'P' : rynek === 'rynekWtorny' ? 'W' : '',
        ]);
      }
      pobrane += rekordy.length;
    }
    ile += pobrane;
  }
  await plik.zamknij();
  razem += ile;
  console.log(`${powiat} ${ile}/${spodziewane}${ile < spodziewane * 0.99 ? ' NIEPEŁNE' : ''} (razem ${razem})`);
});
console.log(`KONIEC lokale: ${razem}`);
