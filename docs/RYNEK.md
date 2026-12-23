# Co już jest na rynku

Przegląd stron producentów z 23 grudnia 2026 r. Ceny i funkcje podajemy za nimi; mogły się zmienić. Jeśli coś jest nieaktualne, [zgłoś to](https://github.com/wisniabobo/dzialkowiec-mcp/issues).

| Narzędzie | Dla kogo | Chłonność | Plan i zagrożenia | Koszt |
| --- | --- | --- | --- | --- |
| **Działkowiec** | kupujący działkę, deweloper, architekt | sama układa budynki, w wariantach, w 3D, PDF, DXF i IFC | rejestry na żywo i odczyt uchwały z cytatami | za darmo, kod otwarty |
| [CapaFit](https://capafit.pl) | deweloper, architekt | automatyczna, raport PDF, DXF | odczyt planu | od kilkudziesięciu złotych za analizę |
| [LandIQ](https://landiq.pl) | deweloper szukający gruntów | 2D i 3D, DXF, wyszukiwarka działek | tak | abonament, od 999 zł miesięcznie za miasto |
| [PUMIAR](https://deweloper.pro/produkt/pumiar-algorytm-chlonnosci/) | deweloper | kalkulator, dane wpisuje się ręcznie | nie | 899 zł |
| [devcheck.pl](https://devcheck.pl) | deweloper | kalkulatory do ręcznego wpisywania | nie | za darmo |
| pracownia architektoniczna | każdy | pełna koncepcja z odpowiedzialnością projektanta | tak | według wyceny |

Za granicą podobne zadanie rozwiązują TestFit, Autodesk Forma, Archistar, Hektar czy Giraffe. Nie znają polskich przepisów, planów ani rejestrów.

Są też inne serwery MCP z polskimi danymi, na przykład [polish-mcp-servers](https://github.com/kamilkaczmareksolutions/polish-mcp-servers) z działkami i planami albo [Cenogram](https://mcpservers.org/servers/cenogram/mcp-server) z transakcjami. Nie liczą chłonności.

## Czym Działkowiec się różni

- **Działa na stronie i w rozmowie.** Wpisujesz numer działki albo pytasz asystenta po polsku i dopytujesz: „a gdyby parking był pod ziemią?”.
- **Podaje zmierzony błąd.** Porównaliśmy wyniki ze 163 prawdziwymi blokami i pokazujemy [wszystkie różnice](METODA.md#dokładność), także złe. Tak samo z [odczytem uchwał](METODA.md#jak-często-się-myli). Na stronach konkurencji nie znaleźliśmy takich liczb.
- **Każda wartość ma źródło.** Plan, przepis, rejestr albo założenie.
- **Sprawdza cudzy projekt.** Wczytuje DXF od architekta i liczy go tymi samymi regułami.
- **Jest otwarty.** Można sprawdzić każdy wzór, poprawić go i uruchomić u siebie.

## W czym inni są lepsi

- LandIQ przeszukuje całe miasta i znajduje działki. Działkowiec ocenia te, które mu wskażesz.
- CapaFit i LandIQ mają konta, zapisane projekty i pomoc techniczną. Tu pomaga społeczność, a publiczny serwer działa bez gwarancji.
- Pracownia bierze odpowiedzialność za koncepcję. Żaden program tego nie robi.
