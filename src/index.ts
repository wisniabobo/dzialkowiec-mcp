#!/usr/bin/env node
import cluster from 'node:cluster';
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
  DZIALKOWIEC_STRONA            katalog ze stroną do oddawania razem z serwerem (tylko --http)
  DZIALKOWIEC_PROCESY           ile procesów ma obsługiwać zapytania (tylko --http)

Opis: https://github.com/wisniabobo/dzialkowiec-mcp`);
} else if (argumenty.includes('--http')) {
  const procesy = Math.min(16, Math.max(1, Number(process.env.DZIALKOWIEC_PROCESY) || 1));
  if (procesy > 1 && cluster.isPrimary) {
    // Liczenie zajmuje cały wątek na kilka sekund; kilka procesów sprawia, że reszta zapytań nie czeka.
    for (let i = 0; i < procesy; i++) cluster.fork();
    let koniec = false;
    cluster.on('exit', () => {
      if (!koniec) setTimeout(() => cluster.fork(), 1000);
    });
    // Proces, który zawiesił się na dziwnym pliku, nie odpowiada na puls. Po minucie zastępuje go nowy.
    const odpowiedzial = new Map<number, number>();
    cluster.on('message', (w) => odpowiedzial.set(w.id, Date.now()));
    setInterval(() => {
      for (const w of Object.values(cluster.workers ?? {})) {
        if (!w?.isConnected()) continue;
        const ostatnio = odpowiedzial.get(w.id) ?? Date.now();
        odpowiedzial.set(w.id, ostatnio);
        if (Date.now() - ostatnio > 60_000) w.process.kill('SIGKILL');
        else w.send('puls');
      }
    }, 10_000);
    for (const s of ['SIGINT', 'SIGTERM'] as const)
      process.once(s, () => {
        koniec = true;
        for (const w of Object.values(cluster.workers ?? {})) w?.process.kill(s);
      });
  } else {
    if (cluster.isWorker) process.on('message', () => process.send?.('jestem'));
    const { uruchomHttp } = await import('./http.js');
    await uruchomHttp();
  }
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
