#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { KONFIG } from './config.js';
import { utworzSerwer } from './server.js';
import { WERSJA } from './zasoby.js';

const argumenty = process.argv.slice(2);

if (argumenty.includes('--version') || argumenty.includes('-v')) {
  console.log(WERSJA);
} else if (['--help', '-h', '--pomoc'].some((x) => argumenty.includes(x))) {
  console.log(`Działkowiec MCP ${WERSJA}

Użycie:
  dzialkowiec-mcp                 serwer przez stdio (Claude Desktop, Claude Code, Gemini CLI, Cursor)
  dzialkowiec-mcp --http          serwer przez HTTP pod /mcp (ChatGPT, Claude w przeglądarce)

Zmienne środowiskowe:
  DZIALKOWIEC_KATALOG           gdzie zapisywać raporty (domyślnie ~/Dzialkowiec)
  DZIALKOWIEC_STOPKA_AI=nie     bez wzmianki o AI w wynikach i plikach
  PORT, HOST, DZIALKOWIEC_TOKEN, DZIALKOWIEC_ADRES_PUBLICZNY   tylko tryb --http

Opis: https://github.com/wisniabobo/dzialkowiec-mcp`);
} else if (argumenty.includes('--http')) {
  const { uruchomHttp } = await import('./http.js');
  await uruchomHttp();
} else {
  // Raporty trafiają do katalogu użytkownika, a model dostaje tylko ścieżki.
  const katalog = KONFIG.katalog || join(homedir(), 'Dzialkowiec');
  serveStdio(() =>
    utworzSerwer({
      wczytajPlik: (sciezka) =>
        readFile(sciezka.startsWith('file:') ? fileURLToPath(sciezka) : sciezka.replace(/^~(?=\/)/, homedir())),
      zapisz: async (nazwa, pliki) => {
        const cel = join(katalog, nazwa);
        await mkdir(cel, { recursive: true });
        return Promise.all(
          pliki.map(async (p) => {
            const sciezka = join(cel, p.nazwa);
            await writeFile(sciezka, p.dane);
            return { nazwa: p.nazwa, uri: pathToFileURL(sciezka).href, mime: p.mime };
          }),
        );
      },
    }),
  );
}
