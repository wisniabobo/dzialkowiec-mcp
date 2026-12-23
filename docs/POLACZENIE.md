# Jak podłączyć Działkowca

Działkę sprawdzisz bez podłączania czegokolwiek na [dzialkowiec.wisnia.dev](https://dzialkowiec.wisnia.dev/sprawdz.html). Ten opis jest dla tych, którzy chcą rozmawiać o niej z asystentem AI.

Działkowiec jest też serwerem MCP: programem, którego używa Claude, ChatGPT, Gemini i inne programy z obsługą MCP.

Nie trzeba kluczy API ani konta w Działkowcu. Płacisz najwyżej za swojego asystenta, według jego cennika.

| Program | Co wybrać | Czego potrzeba |
| --- | --- | --- |
| Claude na komputerze | [plik .mcpb](#claude-desktop) | nic więcej |
| Claude Code | [jedna komenda](#claude-code) | Node 20+ |
| Gemini CLI, Antigravity | [jedna komenda](#gemini-cli-i-antigravity) | Node 20+ |
| VS Code, Cursor i inne | [wpis w pliku JSON](#vs-code-cursor-i-inne) | Node 20+ |
| Claude w przeglądarce i na telefonie | [adres publicznego serwera](#publiczny-serwer) | nic więcej |
| ChatGPT | [adres publicznego serwera](#chatgpt) | plan Business, Enterprise albo Edu |
| zespół, dane tylko u siebie | [własny serwer](#własny-serwer) | serwer z HTTPS |

W przykładach powtarza się adres paczki z najnowszego wydania:

```text
https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz
```

## Publiczny serwer

```text
https://dzialkowiec.wisnia.dev/mcp
```

W Claude (przeglądarka i telefon, także plan bezpłatny z jednym łącznikiem): **Customize → Connectors → + Add → Add custom connector**, wklej adres, bez logowania.

To wspólny, darmowy serwer z limitem zapytań i bez gwarancji działania. Nie zapisuje adresów IP ani tego, kto o co pyta; raporty kasuje po dobie. Do pracy w firmie lepiej postawić [własny](#własny-serwer) albo używać paczki na komputerze: wtedy numery działek idą tylko do urzędowych rejestrów.

## Claude Desktop

1. Pobierz `dzialkowiec-mcp.mcpb` z [najnowszego wydania](https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest).
2. Kliknij plik dwa razy i potwierdź instalację. Gdy system nie wie, czym go otworzyć: **Settings → Desktop app → Extensions → Manage → Advanced settings → Install Extension…**
3. W ustawieniach rozszerzenia możesz wskazać katalog na raporty i wyłączyć wzmiankę o AI.
4. W nowej rozmowie napisz: „Sprawdź działkę 142106_2.0015.1686/7”.

Node.js nie jest potrzebny, Claude Desktop ma własny.

## Claude Code

```bash
claude mcp add --transport stdio --scope user dzialkowiec -- npx -y https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz
```

## Gemini CLI i Antigravity

Gemini CLI:

```bash
gemini mcp add -s user dzialkowiec npx -y https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz
```

Od 18 czerwca 2026 r. na kontach bezpłatnych i Google One miejsce Gemini CLI zajął Antigravity CLI:

```bash
agy mcp add dzialkowiec -- npx -y https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz
```

W aplikacji Antigravity: **Plugins → Installed → MCP Servers → Add MCP Server → Custom**.

W czacie na gemini.google.com nie znaleźliśmy oficjalnego sposobu na dodanie własnego serwera MCP (stan na 23.12.2026).

## VS Code, Cursor i inne

Większość programów czyta plik JSON z listą serwerów. Dla VS Code (Copilot) jest to `.mcp.json` w katalogu projektu. W innych programach szukaj w ustawieniach pozycji „MCP”.

```json
{
  "mcpServers": {
    "dzialkowiec": {
      "command": "npx",
      "args": [
        "-y",
        "https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz"
      ]
    }
  }
}
```

VS Code wymaga jeszcze pola `"type": "stdio"` obok `command`.

## ChatGPT

Własne serwery MCP działają w ChatGPT na stronie (nie w telefonie), w planach Business oraz Enterprise i Edu. W Business dodaje je administrator albo właściciel. Są trzy drogi.

**Publiczny serwer.** **Plugins → + → Add custom MCP server**, adres `https://dzialkowiec.wisnia.dev/mcp`, „No authentication”.

**Tunel OpenAI**, bez wystawiania czegokolwiek do internetu. Utwórz tunel w [ustawieniach platformy](https://platform.openai.com/settings/organization/tunnels), pobierz [tunnel-client](https://github.com/openai/tunnel-client/releases/latest) i uruchom:

```bash
tunnel-client init --profile dzialkowiec --tunnel-id TWOJ_TUNEL --mcp-command "npx -y https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz"
```

```bash
tunnel-client run --profile dzialkowiec
```

**Własny serwer** z adresem HTTPS, jak [niżej](#własny-serwer). W polu adresu podaj `https://twoj-adres/mcp/TWOJ_TOKEN` i wybierz „No authentication”: token jest wtedy częścią adresu, więc nikomu go nie pokazuj.

Potem w ChatGPT: **Plugins → + → Add custom MCP server**, wybór tunelu albo adresu, potwierdzenie ostrzeżenia i **Create as a plugin**.

## Własny serwer

Potrzebny, gdy asystent działa w przeglądarce albo gdy z jednej instalacji korzysta cały zespół.

```bash
docker build -t dzialkowiec https://github.com/wisniabobo/dzialkowiec-mcp.git
```

```bash
docker run -d -p 3333:3333 -e DZIALKOWIEC_TOKEN=wpisz-dlugi-losowy-ciag -e DZIALKOWIEC_ADRES_PUBLICZNY=https://twoj-adres dzialkowiec
```

Bez Dockera:

```bash
npx -y https://github.com/wisniabobo/dzialkowiec-mcp/releases/latest/download/dzialkowiec-mcp.tgz --http
```

Przed serwerem postaw coś, co obsługuje HTTPS na porcie 443 (Caddy, nginx, Cloudflare Tunnel).

W Claude adres to `https://twoj-adres/mcp`, logowanie „API key”, wysyłanie jako „Authorization: Bearer” i Twój token.

Ze stroną „Sprawdź działkę” i nginx na Ubuntu: skrypt [wdrozenie/wdroz.sh](../wdrozenie/wdroz.sh) zakłada osobnego użytkownika, ogranicza usłudze procesor i pamięć, zdobywa certyfikat, a gdy nowe wydanie nie wstanie, wraca do poprzedniego.

```bash
wdrozenie/wdroz.sh root@twoj-serwer dzialki.example.pl
```

| Zmienna | Znaczenie | Domyślnie |
| --- | --- | --- |
| `PORT`, `HOST` | na czym nasłuchuje tryb `--http` | `3333`, `127.0.0.1` |
| `DZIALKOWIEC_TOKEN` | wymagany token; ustaw go zawsze, gdy serwer widać z internetu | brak |
| `DZIALKOWIEC_ADRES_PUBLICZNY` | adres w linkach do raportów | adres lokalny |
| `DZIALKOWIEC_LIMIT` | zapytań na minutę z jednego IP | `90` |
| `DZIALKOWIEC_STRONA` | katalog ze stroną (`strona/gotowa`); włącza stronę i jej API | brak |
| `DZIALKOWIEC_PROCESY` | ile procesów obsługuje zapytania | `1` |
| `DZIALKOWIEC_PAMIEC` | katalog na teksty uchwał i raporty; pusta wartość wyłącza pamięć na dysku | katalog tymczasowy |
| `DZIALKOWIEC_MAKS_PLIK_MB` | największa uchwała, jaką warto pobrać | `100` |
| `DZIALKOWIEC_KATALOG` | gdzie zapisywać raporty (tryb lokalny) | `~/Dzialkowiec` |
| `DZIALKOWIEC_STOPKA_AI` | `nie` usuwa wzmiankę o AI z wyników i plików | `tak` |
| `DZIALKOWIEC_TIMEOUT_MS` | ile czekać na odpowiedź urzędowego serwera | `12000` |

W trybie HTTP raporty leżą na serwerze przez dobę, pod adresem nie do odgadnięcia. Prośba o sprawdzenie danych zostaje w plikach zawsze, także po wyłączeniu wzmianki o AI.

## Gdy coś nie działa

- **Asystent nie widzi narzędzi.** Zacznij nową rozmowę i sprawdź listę serwerów (`/mcp` w Claude Code i Gemini CLI).
- **„Nie udało się ustalić”, „serwer nie odpowiada”.** Urzędowe serwery miewają przerwy. Działkowiec mówi wtedy wprost, czego nie sprawdził. Powtórz po kilku minutach.
- **Widok 3D się nie pokazuje.** Nie każdy program wyświetla okna aplikacji MCP. Poproś o raport: `model-3d.html` otworzysz w każdej przeglądarce.
