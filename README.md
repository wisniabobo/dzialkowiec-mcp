<div align="center">

<img src="strona/ikona.svg" width="72" height="72" alt="">

# Działkowiec

**Co da się zbudować na tej działce?**
Wpisz numer na stronie albo zapytaj w Claude, ChatGPT i Gemini. Dostaniesz plan, zagrożenia, PUM i model 3D.

### [Sprawdź działkę →](https://dzialkowiec.wisnia.dev/sprawdz.html)

[Przykłady 3D](https://dzialkowiec.wisnia.dev/) · [Przykład w PDF](przyklad.pdf) · [W czacie](#w-czacie) · [Jak liczy](docs/METODA.md) · [English](#in-english)

<img src="docs/obrazy/obrot.png" width="640" alt="Obracający się model bloku ułożonego przez narzędzie na prawdziwej działce w Krakowie">

</div>

Działkowiec to darmowe narzędzie z otwartym kodem: strona internetowa i serwer MCP dla asystentów AI. Podajesz numer polskiej działki, a program:

- **sprawdza, czy wolno budować**: plan miejscowy i ogólny, warunki zabudowy, dojazd,
- **czyta uchwałę** i podaje limity dla tego jednego terenu, każdy z cytatem; wyłapuje też zakaz budowy schowany na końcu zapisów,
- **ostrzega przed tym, co boli po zakupie**: powódź, osuwiska, sieci na działce, linie energetyczne, ochrona przyrody, zabytki, las i dziewięć innych rzeczy,
- **sam układa budynek**: bloki, szeregi, bliźniaki, domy, biura, sklepy i hale, w zgodzie z warunkami technicznymi z 2026 r.,
- **liczy PUM**, mieszkania, parking, zieleń i słońce w oknach, a w osobnym wariancie pokazuje, ile da się legalnie upchnąć,
- **oddaje gotowe pliki**: raport PDF, rysunek CAD (DXF), IFC, model 3D,
- **sprawdza projekt architekta** z pliku DXF.

Radzi sobie z jedną działką, dziesięcioma naraz i całym obrębem, z wąskim paskiem i z domem na dwóch działkach.

## Sprawdzone na prawdziwych budynkach

<img src="docs/obrazy/porownanie.png" width="760" alt="Po lewej blok, który stoi w Krakowie: 7228 m² PUM. Po prawej budynek policzony przez narzędzie: 6933 m² PUM, tak samo skręcony wzdłuż granicy.">

Lewy budynek stoi w Krakowie. Prawy ułożyło narzędzie, które dostało samą działkę i limity, jakie ten blok wykorzystał. Tak samo policzyliśmy **163 działki** z prawdziwymi blokami:

| | |
| --- | --- |
| typowa różnica PUM | **9,8%** |
| w granicach 10% / 20% | 52% / 77% działek |
| największe pomyłki | −43% i +59% |

Działek nie wybieraliśmy. [Wszystkie wyniki](nauka/porownanie.csv), także złe, są w repozytorium, a [powody pomyłek](docs/METODA.md#kiedy-myli-się-najbardziej) w opisie metody.

Odczyt uchwał sprawdzaliśmy osobno, na planach z gmin, których program wcześniej nie widział. W ostatniej próbie zgadzało się 60 liczb z 60, w najgorszej 28 z 49. Dlatego przy każdej liczbie stoi zdanie, z którego pochodzi. [Wszystkie próby](docs/METODA.md#jak-często-się-myli).

## Najprościej: na stronie

Otwórz [dzialkowiec.wisnia.dev](https://dzialkowiec.wisnia.dev/sprawdz.html) i wpisz numer działki, adres albo współrzędne. Bez konta i instalacji. Limity możesz poprawić, a budynek przeliczy się na oczach. Raport PDF, DXF i IFC pobierzesz jednym kliknięciem.

## W czacie

Asystent prowadzi całą rozmowę: porównuje warianty, tłumaczy przepisy, sprawdza projekt architekta.

**Claude na komputerze:** pobierz [dzialkowiec-mcp.mcpb](https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.mcpb), kliknij dwa razy, potwierdź.

**Claude w przeglądarce i na telefonie:** dodaj łącznik z adresem `https://dzialkowiec.wisnia.dev/mcp`.

**Claude Code** (Node 20+):

```bash
claude mcp add --transport stdio --scope user dzialkowiec -- npx -y https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz
```

**Gemini CLI** (Node 20+):

```bash
gemini mcp add -s user dzialkowiec npx -y https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz
```

ChatGPT, Antigravity, VS Code, Cursor i własny serwer: [docs/POLACZENIE.md](docs/POLACZENIE.md).

Nie ma kont, kluczy ani opłat. Płacisz najwyżej za swojego asystenta.

## Zapytaj na przykład

> Sprawdź działkę 142106_2.0015.1686/7. Czy jest coś, co przekreśla budowę?

> Przeczytaj uchwałę i policz blok z garażem podziemnym oraz wariant, który wyciska z planu maksimum.

> Kupuję działki 6509–6518 w tym obrębie. Ile mieszkań zmieści się na wszystkich razem?

> Architekt przysłał koncepcję w DXF. Czy trzyma się przepisów i ile ma PUM?

> Zrób raport PDF dla wspólnika, bez wzmianki o AI.

## Co potrafi

| Narzędzie | Do czego służy |
| --- | --- |
| `analizuj_dzialke` | wymiary, dojazd, plan, zagrożenia; od tego się zaczyna |
| `sprawdz_plan` | plan miejscowy i ogólny z rysunkiem i symbolem terenu |
| `czytaj_uchwale` | zapisy uchwały dla jednego terenu i zasady parkowania |
| `policz_chlonnosc` | warianty zabudowy, PUM, kontrola przepisów, widok 3D i CAD w rozmowie |
| `sprawdz_projekt` | te same reguły dla projektu z pliku DXF |
| `sprawdz_zagrozenia` | 16 kategorii: fakt, skutek dla budowy, co zrobić, źródło |
| `transakcje_w_okolicy` | ceny z aktów notarialnych; na prośbę bardzo orientacyjny przedział |
| `przygotuj_raport` | PDF z planem w skali, model 3D, DXF, IFC, GLB, GeoJSON, CSV |

Każda liczba w odpowiedzi ma źródło: plan, przepis, rejestr albo założenie. Gdy urzędowy serwer milczy, widać „brak danych”, a nie domysł. Gdy działkę obejmuje plan, a jego limitów nie udało się odczytać, program nie podaje żadnych metrów, tylko mówi, czego brakuje.

## Dokumentacja

- [Jak to liczy i jak często się myli](docs/METODA.md)
- [Skąd są dane](docs/ZRODLA.md)
- [Rysunek CAD bez AutoCAD-a](docs/CAD.md)
- [Podłączenie do asystentów i własny serwer](docs/POLACZENIE.md)
- [Co jeszcze jest na rynku](docs/RYNEK.md)
- [Na czym się uczył i jak to powtórzyć](nauka/README.md)

## Czego nie zrobi

Nie zajrzy do księgi wieczystej, nie zbada gruntu i nie zastąpi architekta. To wstępna koncepcja: mówi, czy warto iść dalej i o co pytać. Przed zakupem sprawdź dane w urzędzie i u projektanta.

## Pomóż

Najwięcej daje zgłoszenie, że [wynik nie zgadza się z rzeczywistością](https://github.com/wisniabobo/dzialkowiec-mcp/issues/new?template=zly-wynik.yml). Jak pracować z kodem: [CONTRIBUTING.md](CONTRIBUTING.md).

Licencja [MIT](LICENSE). Dane, kroje i biblioteki: [NOTICE.md](NOTICE.md).

---

## In English

Działkowiec is a free, open-source MCP server that answers one question: *what can be built on this plot of land in Poland?* It works [in the browser](https://dzialkowiec.wisnia.dev/sprawdz.html) and inside Claude, ChatGPT and Gemini. Given a parcel ID, it reads the zoning plan, checks 16 kinds of hazards in public registers, lays out buildings that comply with the 2026 Polish building code, computes usable floor area, parking and sunlight, and shows the result in 3D. It exports PDF, DXF, IFC and GLB, and checks an architect's DXF against the same rules.

We compared it with 163 real apartment buildings: the typical difference in usable area is 9.8%, and [every result is published](nauka/porownanie.csv). The data covers Poland only. Tool output is in Polish; your assistant can answer in any language.
