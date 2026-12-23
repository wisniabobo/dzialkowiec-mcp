# Skąd są dane

Wszystkie źródła są publiczne i bezpłatne. Żadne nie wymaga klucza. Zapytania idą na żywo, więc wynik jest tak świeży, jak rejestr.

| Co | Skąd | Usługa |
| --- | --- | --- |
| granice i numery działek, obrysy budynków | GUGiK | [ULDK](https://uldk.gugik.gov.pl/) |
| użytki, klasa gruntu, grupa właścicieli | starostwa przez GUGiK | Krajowa Integracja Ewidencji Gruntów |
| adresy | GUGiK | [usługa geokodowania](https://services.gugik.gov.pl/uug/) |
| wysokości terenu i spadki | GUGiK | numeryczny model terenu |
| sieci uzbrojenia | starostwa przez GUGiK | Krajowa Integracja Uzbrojenia Terenu |
| plany miejscowe: zasięg, symbol, link do uchwały | gminy przez GUGiK | Krajowa Integracja Miejscowych Planów |
| plany ogólne, projekty, obszary uzupełnienia zabudowy | gminy | [Rejestr Urbanistyczny](https://rejestr-urbanistyczny.gov.pl), GUGiK |
| uchwały składające się na plan, z datami i pozycją w dzienniku | gminy | Rejestr Urbanistyczny |
| ogłoszone teksty uchwał | wojewodowie | dzienniki urzędowe 13 województw |
| treść uchwał | dzienniki urzędowe, BIP | link z rejestru |
| ceny transakcyjne | starostwa przez GUGiK | Rejestr Cen Nieruchomości |
| zagrożenie powodziowe | Wody Polskie | ISOK, mapy zagrożenia powodziowego |
| osuwiska, podtopienia, tereny górnicze i złoża | Państwowy Instytut Geologiczny | SOPO, MIDAS, mapy hydrogeologiczne |
| parki, rezerwaty, Natura 2000 | Generalna Dyrekcja Ochrony Środowiska | WMS GDOŚ |
| zabytki z rejestru | Narodowy Instytut Dziedzictwa | usługa INSPIRE |
| drogi, tory, linie energetyczne, cmentarze, sklepy, przystanki | OpenStreetMap | Overpass |
| linie energetyczne, wody, a w zapasie tory, drogi, cmentarze i lasy | GUGiK | mapa topograficzna BDOT10k |
| czas oczekiwania na pozwolenie | Główny Urząd Nadzoru Budowlanego | rejestr RWDZ, policzony wcześniej |

Zasady korzystania z danych są w [NOTICE.md](../NOTICE.md), a kod zapytań w [src/data](../src/data).

## Gdy źródło milczy

Urzędowe serwery miewają przerwy. Jedno martwe źródło nie zatrzymuje analizy: reszta się liczy, a przy brakującym punkcie widać „brak danych” i co sprawdzić ręcznie. Serwer, który dwa razy nie odpowiedział, przez trzy minuty nie jest pytany.

## Czego nie ma w żadnym publicznym rejestrze

Narzędzie wypisuje to przy każdej analizie, żeby cisza nie wyglądała jak „wszystko w porządku”:

- księga wieczysta: własność, hipoteki, służebności, roszczenia,
- zanieczyszczenie gruntu i dawne wysypiska,
- nośność gruntu i poziom wody gruntowej,
- wolne moce sieci i warunki przyłączenia,
- planowane drogi i wywłaszczenia oraz obszary ograniczonego użytkowania lotnisk,
- strefy ochronne ujęć wody ustanowione aktami miejscowymi.
