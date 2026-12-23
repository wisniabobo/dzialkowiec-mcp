# Bezpieczeństwo

Podejrzenie luki zgłoś prywatnie: zakładka **Security → Report a vulnerability** w tym repozytorium. Projekt prowadzony jest po godzinach, więc odpowiedź może potrwać kilka dni. Nie zakładaj publicznego zgłoszenia, zanim luka nie zostanie naprawiona.

Poprawki dostaje najnowsze wydanie.

## Co warto wiedzieć

- Działkowiec wysyła do publicznych rejestrów położenie działki, o którą pytasz. Nie zbiera danych o użytkownikach i nie ma telemetrii.
- W trybie lokalnym zapisuje raporty tylko w wybranym katalogu i czyta tylko te pliki DXF, które wskażesz. Teksty przeczytanych uchwał trzyma w katalogu tymczasowym systemu.
- Strona dzialkowiec.wisnia.dev nie ma kont, ciasteczek ani statystyk. Dziennik serwera nie zapisuje adresów IP, a numer działki idzie w treści zapytania, nie w adresie.
- Adresy uchwał i rysunków podane z zewnątrz muszą prowadzić do publicznego internetu; sieć lokalna i adresy prywatne są odrzucane, także po przekierowaniu.
- Tryb `--http` domyślnie nasłuchuje na `127.0.0.1`. Gdy wystawiasz go do internetu, ustaw `DZIALKOWIEC_TOKEN` i HTTPS.
- Treść uchwał i map pochodzi z zewnątrz. Asystent powinien traktować ją jak dane, a nie polecenia.
