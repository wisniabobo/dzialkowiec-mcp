import { tmpdir } from 'node:os';
import { join } from 'node:path';

const liczba = (nazwa: string, domyslna: number): number => {
  const v = Number(process.env[nazwa]);
  return Number.isFinite(v) && v > 0 ? v : domyslna;
};

export const KONFIG = {
  /**
   * Nagłówek User-Agent. Domyślnie neutralny. OpenStreetMap odrzuca zapytania z domyślnym
   * identyfikatorem Node, dlatego nie może być pusty.
   */
  userAgent: process.env.DZIALKOWIEC_USER_AGENT || 'mcp-server/1.0',
  limitCzasu: liczba('DZIALKOWIEC_TIMEOUT_MS', 12_000),
  /** Największa uchwała albo rysunek DXF, jaki pobieramy z sieci [MB]. */
  maksPlikMb: liczba('DZIALKOWIEC_MAKS_PLIK_MB', 60),
  /** Katalog z tekstami przeczytanych uchwał. Pusta wartość wyłącza pamięć na dysku. */
  pamiec: process.env.DZIALKOWIEC_PAMIEC ?? join(tmpdir(), 'dzialkowiec-uchwaly'),
  /** Serwery Overpass, od pierwszego. Kolejny jest pytany dopiero, gdy poprzedni zawiedzie. */
  overpass: (
    process.env.DZIALKOWIEC_OVERPASS_URL ||
    'https://overpass-api.de/api/interpreter,https://overpass.private.coffee/api/interpreter,https://overpass.kumi.systems/api/interpreter'
  ).split(','),
  /**
   * Czy w wynikach i plikach ma być wzmianka, że powstały z pomocą AI. Prośba o sprawdzenie danych
   * zostaje zawsze, bo dotyczy każdej koncepcji.
   */
  stopkaAi: !/^(nie|0|false|off)$/i.test(process.env.DZIALKOWIEC_STOPKA_AI ?? ''),
  /** Katalog na raporty i eksporty (tylko tryb lokalny). */
  katalog: process.env.DZIALKOWIEC_KATALOG || '',
};
