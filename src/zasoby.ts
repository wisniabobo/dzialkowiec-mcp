import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

/** Pliki dołączone do paczki obok zbudowanego serwera (widok 3D, czcionki, moduł WASM). */
const katalog = import.meta.url.endsWith('.ts') ? '../dist/zasoby/' : './zasoby/';
const adresPliku = (nazwa: string) => new URL(katalog + nazwa, import.meta.url);

export const zasob = (nazwa: string): Promise<Buffer> => readFile(adresPliku(nazwa));

/** Wpisywana w kod przy budowaniu; przy uruchamianiu ze źródeł czytana z package.json. */
declare const __WERSJA__: string | undefined;
export const WERSJA: string =
  typeof __WERSJA__ === 'string'
    ? __WERSJA__
    : (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string }).version;
