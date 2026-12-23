# Jak pomóc

Najcenniejsze jest zgłoszenie, że **wynik nie zgadza się z rzeczywistością**: numer działki, limity, co policzyło narzędzie i co jest naprawdę. Służy do tego szablon „Zły wynik”.

## Praca z kodem

Potrzebny jest Node.js 20 albo nowszy.

```bash
git clone https://github.com/wisniabobo/dzialkowiec-mcp.git
```

```bash
npm install
```

```bash
npm run check
```

`npm run check` sprawdza typy, styl i uruchamia testy. Testy nie wymagają sieci: odpowiedzi urzędów są nagrane w `test/nagrania`. Żywe usługi sprawdza osobno `npm run test:live`, a gotową paczkę na wybranej wersji Node `npm run dymny -- /ścieżka/do/node`.

Odczyt uchwał pilnuje `test/dane/uchwaly.json`: prawdziwe zapisy z kilkudziesięciu gmin i limity sprawdzone wzrokiem. Gdy program źle przeczytał uchwałę Twojej gminy, dopisz ją tam razem z poprawką.

| Katalog | Co w nim jest |
| --- | --- |
| `src/data` | zapytania do rejestrów i map |
| `src/engine` | chłonność: obszar zabudowy, układy budynków, bilans, słońce, parkingi |
| `src/law` | przepisy: liczby z numerem paragrafu i dziennika ustaw |
| `src/render`, `src/ui` | rysunki, PDF i widok 3D |
| `src/cad`, `src/export` | DXF, IFC, GLB, GeoJSON |
| `strona` | strona internetowa: wyszukiwarka działek, przykłady, podgląd DXF |
| `wdrozenie` | uruchomienie na własnym serwerze z Ubuntu |
| `nauka` | skrypty, które uczą modele na polskich danych i porównują je z rzeczywistością |

## Zasady

1. **Liczba ma źródło.** Przepis: paragraf i dziennik ustaw. Dane: rejestr. Reszta to założenie i tak ma być nazwana w wyniku.
2. **Brak danych to też odpowiedź.** Gdy serwer milczy, użytkownik ma się o tym dowiedzieć.
3. **Zmiana w silniku wymaga porównania.** Uruchom `npm run porownanie` i podaj w opisie zmiany błąd przed i po. Jak przygotować dane, mówi [nauka/README.md](nauka/README.md).
4. **Teksty po polsku i po ludzku.** Czyta je ktoś, kto kupuje pierwszą działkę.
5. Kod, komentarze i nazwy są po polsku, bez znaków diakrytycznych w identyfikatorach.

Zgłaszając zmianę, zgadzasz się na jej publikację na licencji MIT.
