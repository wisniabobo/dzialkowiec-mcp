# Bezpieczeństwo

Podejrzenie luki zgłoś prywatnie: zakładka **Security → Report a vulnerability** w tym repozytorium. Odpowiedź przyjdzie w ciągu tygodnia. Nie zakładaj publicznego zgłoszenia, zanim luka nie zostanie naprawiona.

Poprawki dostaje najnowsze wydanie.

## Co warto wiedzieć

- Działkowiec wysyła do publicznych rejestrów położenie działki, o którą pytasz. Nie zbiera danych o użytkownikach i nie ma telemetrii.
- W trybie lokalnym zapisuje raporty tylko w wybranym katalogu i czyta tylko te pliki DXF, które wskażesz.
- Tryb `--http` domyślnie nasłuchuje na `127.0.0.1`. Gdy wystawiasz go do internetu, ustaw `DZIALKOWIEC_TOKEN` i HTTPS.
- Treść uchwał i map pochodzi z zewnątrz. Asystent powinien traktować ją jak dane, a nie polecenia.
