# Dane, kroje i biblioteki

Kod Działkowca jest na licencji [MIT](LICENSE). Dane i materiały, z których korzysta, mają własne zasady.

## Dane publiczne

Działkowiec pyta te usługi na żywo, w chwili analizy. Nie rozpowszechnia ich baz.

| Dane | Podmiot | Zasady |
| --- | --- | --- |
| działki, budynki, użytki, ukształtowanie terenu, sieci, adresy (ULDK, KIEG, NMT, KIUT, UUG) | Główny Urząd Geodezji i Kartografii, starostwa | udostępniane bezpłatnie; podaj źródło: GUGiK, geoportal.gov.pl |
| plany miejscowe i ogólne (KIMPZP, Rejestr Urbanistyczny) | GUGiK, gminy, ministerstwo właściwe ds. planowania | informacja publiczna; wiążąca jest uchwała, nie mapa |
| transakcje (Rejestr Cen Nieruchomości) | starostwa, GUGiK | informacja publiczna |
| pozwolenia na budowę | Główny Urząd Nadzoru Budowlanego | informacja publiczna |
| zagrożenie powodziowe (ISOK) | Wody Polskie | informacja publiczna |
| osuwiska, podtopienia, złoża (SOPO, MIDAS) | Państwowy Instytut Geologiczny – PIB | podaj źródło |
| formy ochrony przyrody | Generalna Dyrekcja Ochrony Środowiska | informacja publiczna |
| zabytki | Narodowy Instytut Dziedzictwa | podaj źródło |
| drogi, budynki i usługi w okolicy | © autorzy [OpenStreetMap](https://www.openstreetmap.org/copyright) | [ODbL 1.0](https://opendatacommons.org/licenses/odbl/) |

Zestawienia w repozytorium (`src/engine/wzorce.json`, `test/dane`, `nauka/porownanie.csv`) to statystyki i pojedyncze wartości policzone z danych GUGiK, starostw i GUNB. Są w nich identyfikatory działek z blokami, ale nie ma nazwisk, adresów ani numerów ksiąg wieczystych. Zapisy uchwał w `test/dane/uchwaly.json` to akty prawa miejscowego, a te nie podlegają prawu autorskiemu (art. 4 ustawy o prawie autorskim i prawach pokrewnych).

## Kroje pisma

[Barlow i Barlow Condensed](https://github.com/jpt/barlow), © 2017 The Barlow Project Authors, licencja [SIL Open Font License 1.1](https://openfontlicense.org).

## Biblioteki

Pełna lista bibliotek w paczce, z treścią licencji, powstaje przy każdym budowaniu w pliku `dist/LICENCJE.txt`. Najważniejsze: [three.js](https://threejs.org) (MIT), [clipper2-ts](https://github.com/countertype/clipper2-ts) (BSL-1.0), [PDFKit](https://pdfkit.org) (MIT), [resvg](https://github.com/yisibl/resvg-js) (MPL-2.0), [PDF.js](https://mozilla.github.io/pdf.js/) przez unpdf (Apache-2.0) i [MCP TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk).
