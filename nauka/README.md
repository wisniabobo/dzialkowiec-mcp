# Jak uczył się Działkowiec

Silnik nie zgaduje, ile mieszkań mieści polski blok ani jak długo czeka się na pozwolenie. Wylicza to z publicznych rejestrów. Tu są skrypty, które robią to od zera, i porównanie wyniku z budynkami, które stoją.

To nie sieć neuronowa. Wynikiem nauki jest [wzorce.json](../src/engine/wzorce.json): zbiorcze liczby, które można przeczytać i zakwestionować.

## Powtórz to sam

Potrzeba Node.js 24 lub nowszego (skrypt 2 używa wbudowanego SQLite), około pół gigabajta miejsca i kilku godzin pobierania. Serwery są publiczne, więc skrypty pytają je oszczędnie. Dane trafiają do katalogu `dane-nauka`, którego git nie śledzi.

| Krok | Skrypt                                   | Co robi                                                          |
| ---- | ---------------------------------------- | ---------------------------------------------------------------- |
| 1    | `node nauka/1-transakcje.mjs dane-nauka` | transakcje lokali, domów i budynków z Rejestru Cen Nieruchomości |
| 2    | `node nauka/2-budynki.mjs dane-nauka`    | wymiary budynków z BDOT10k                                       |
| 3    | `node nauka/3-pozwolenia.mjs dane-nauka` | rejestr pozwoleń na budowę GUNB                                  |
| 4    | `node nauka/4-wzorce.mjs dane-nauka`     | liczy `wzorce.json` i próbki do testów                           |
| 5    | `npm run porownanie -- dane-nauka`       | liczy prawdziwe działki i porównuje z tym, co na nich stoi       |
| 6    | `npm run przyklad -- dane-nauka`         | odświeża zapisane wyniki i składa `przyklad.pdf`                 |

Kroki 1–3 i 5 zapisują to, co już pobrały, i po przerwaniu ruszają dalej. Krok 5 można podzielić na procesy, na przykład `npm run porownanie -- dane-nauka 500 1/4`.

Bez pobierania danych działa `npm run przyklad`: liczy bieżącym silnikiem działki zapisane w `przyklad.json`.

## Jak powstaje porównanie

1. Z transakcji wybieramy bloki, w których znamy co najmniej 90% mieszkań o ciągłej numeracji. Suma powierzchni mieszkań to prawdziwe PUM.
2. Z ewidencji bierzemy działkę, obrys budynku i liczbę kondygnacji. Odpadają bloki, których działki już nie ma, stoją na kilku działkach albo na terenie całego osiedla.
3. Narzędzie dostaje działkę i limity, które budynek naprawdę wykorzystał: powierzchnię zabudowy, intensywność, kondygnacje, odległość od ulicy i ściany w granicy.
4. Porównujemy PUM z wariantem, który ma go najwięcej, bez wariantu maksymalnego.

Limity wzięte z budynku sprawdzają silnik, a nie plan. Dlatego jest też druga próba: 21 bloków z limitami przepisanymi z uchwał (`plany.json`).

## Pliki

| Plik                      | Zawartość                                              |
| ------------------------- | ------------------------------------------------------ |
| `porownanie.csv`          | 163 działki: co stoi, co wyszło, co ograniczało        |
| `porownanie.json`         | ile bloków odpadło i dlaczego                          |
| `przyklad.json`           | geometria działek użytych w `przyklad.pdf` i w testach |
| `plany.json`              | limity 21 terenów z numerem uchwały i dziennika        |
| `bloki.ts`, `wspolne.mjs` | wspólne funkcje                                        |

W danych nie ma nazwisk, adresów, numerów aktów ani cen konkretnych transakcji.
