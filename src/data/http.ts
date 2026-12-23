import { setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';
import { KONFIG } from '../config.js';

// Domyślne pół sekundy na nawiązanie połączenia to za mało przy wolniejszym łączu.
setDefaultAutoSelectFamilyAttemptTimeout(1500);

/** Błąd źródła danych. Komunikat jest gotowy do pokazania użytkownikowi. */
export class BladZrodla extends Error {
  constructor(
    readonly zrodlo: string,
    komunikat: string,
    readonly status?: number,
  ) {
    super(`${zrodlo}: ${komunikat}`);
    this.name = 'BladZrodla';
  }
}

export interface OpcjePobrania {
  zrodlo: string;
  limitCzasu?: number;
  /** Jak długo wolno użyć zapamiętanej odpowiedzi [ms]. */
  waznosc?: number;
  proby?: number;
  /** Przerwa przed pierwszym ponowieniem [ms]; każda następna trwa trzy razy dłużej. */
  przerwa?: number;
  body?: string;
  naglowki?: Record<string, string>;
  maksBajtow?: number;
}

export interface Odpowiedz {
  dane: Buffer;
  typ: string;
  url: string;
}

const MINUTA = 60_000;
export const GODZINA = 60 * MINUTA;
const MAKS_WPISOW = 400;
const MAKS_PAMIEC = 60 * 1024 * 1024;
const pamiec = new Map<string, { o: Odpowiedz; doKiedy: number }>();
let zajeta = 0;

function zapamietaj(klucz: string, o: Odpowiedz, waznosc: number): void {
  if (o.dane.length > MAKS_PAMIEC / 10) return;
  pamiec.set(klucz, { o, doKiedy: Date.now() + waznosc });
  zajeta += o.dane.length;
  for (const [k, v] of pamiec) {
    if (pamiec.size <= MAKS_WPISOW && zajeta <= MAKS_PAMIEC) break;
    pamiec.delete(k);
    zajeta -= v.o.dane.length;
  }
}

/** Najwyżej kilka równoległych zapytań na serwer, żeby nie obciążać publicznych usług. */
const NA_SERWER = 6;
/** ULDK odpowiada w ułamku sekundy, a teren z setek działek wymaga setek zapytań. */
const WIECEJ: Record<string, number> = { 'uldk.gugik.gov.pl': 16 };
const wToku = new Map<string, number>();
const kolejki = new Map<string, (() => void)[]>();

async function zajmij(serwer: string): Promise<() => void> {
  if ((wToku.get(serwer) ?? 0) >= (WIECEJ[serwer] ?? NA_SERWER))
    await new Promise<void>((ok) => {
      const k = kolejki.get(serwer) ?? [];
      k.push(ok);
      kolejki.set(serwer, k);
    });
  else wToku.set(serwer, (wToku.get(serwer) ?? 0) + 1);
  return () => {
    const nastepny = kolejki.get(serwer)?.shift();
    if (nastepny) nastepny();
    else wToku.set(serwer, (wToku.get(serwer) ?? 1) - 1);
  };
}

const ZERWANE = /UND_ERR_SOCKET|ECONNRESET|EPIPE/;

/**
 * Serwer, który dwa razy z rzędu nie odpowiedział w terminie, przez trzy minuty nie jest pytany.
 * Dotyczy źródeł pomocniczych (jedna próba), żeby awaria urzędu nie wydłużała każdej analizy.
 */
const PRZERWA_PO_CISZY = 3 * MINUTA;
const cisza = new Map<string, { ile: number; doKiedy: number }>();
const milczy = (serwer: string, proby: number) =>
  proby === 1 && (cisza.get(serwer)?.ile ?? 0) >= 2 && (cisza.get(serwer)?.doKiedy ?? 0) > Date.now();
const oczekujace = new Map<string, Promise<Odpowiedz>>();

export function pobierz(url: string, o: OpcjePobrania): Promise<Odpowiedz> {
  const klucz = o.body ? `${url}\n${o.body}` : url;
  const z = pamiec.get(klucz);
  if (z && z.doKiedy > Date.now()) return Promise.resolve(z.o);
  const trwa = oczekujace.get(klucz);
  if (trwa) return trwa;
  const p = pobierzTeraz(url, o)
    .then((odp) => {
      if (o.waznosc !== 0) zapamietaj(klucz, odp, o.waznosc ?? 10 * MINUTA);
      return odp;
    })
    .finally(() => oczekujace.delete(klucz));
  oczekujace.set(klucz, p);
  return p;
}

async function pobierzTeraz(url: string, o: OpcjePobrania): Promise<Odpowiedz> {
  const serwer = new URL(url).host;
  const limit = o.limitCzasu ?? KONFIG.limitCzasu;
  const proby = o.proby ?? 2;
  let ostatni: BladZrodla | null = null;
  let zerwane = 0;
  for (let i = 0; i < proby + zerwane; i++) {
    if (i > 0) await new Promise((r) => setTimeout(r, (o.przerwa ?? 350) * 3 ** Math.min(1, i - 1)));
    const zwolnij = await zajmij(serwer);
    try {
      if (milczy(serwer, proby)) throw new BladZrodla(o.zrodlo, 'serwer nie odpowiada');
      const r = await fetch(url, {
        method: o.body ? 'POST' : 'GET',
        body: o.body,
        headers: { 'user-agent': KONFIG.userAgent, ...o.naglowki },
        signal: AbortSignal.timeout(limit),
      });
      cisza.delete(serwer);
      if (!r.ok) {
        ostatni = new BladZrodla(o.zrodlo, `serwer odpowiedział kodem ${r.status}`, r.status);
        await r.body?.cancel();
        if (r.status < 500 && r.status !== 429) throw ostatni;
        continue;
      }
      return { dane: await czytaj(r, o), typ: r.headers.get('content-type') ?? '', url: r.url || url };
    } catch (e) {
      if (e instanceof BladZrodla && (e.status ?? 500) < 500 && e.status !== 429) throw e;
      // Serwery geoportalu potrafią zerwać co któreś połączenie bez odpowiedzi. Następne zwykle przechodzi,
      // więc takie próby nie liczą się do limitu (najwyżej trzy).
      if (ZERWANE.test(String((e as { cause?: { code?: string } }).cause?.code)) && zerwane < 3) zerwane++;
      if ((e as Error).name === 'TimeoutError')
        cisza.set(serwer, { ile: (cisza.get(serwer)?.ile ?? 0) + 1, doKiedy: Date.now() + PRZERWA_PO_CISZY });
      ostatni =
        e instanceof BladZrodla
          ? e
          : new BladZrodla(
              o.zrodlo,
              (e as Error).name === 'TimeoutError'
                ? `brak odpowiedzi w ${Math.round(limit / 1000)} s`
                : 'brak połączenia',
            );
    } finally {
      zwolnij();
    }
  }
  throw ostatni ?? new BladZrodla(o.zrodlo, 'nieznany błąd');
}

async function czytaj(r: Response, o: OpcjePobrania): Promise<Buffer> {
  const maks = o.maksBajtow ?? 25 * 1024 * 1024;
  if (Number(r.headers.get('content-length') ?? 0) > maks) throw new BladZrodla(o.zrodlo, 'plik jest za duży', 413);
  const czesci: Uint8Array[] = [];
  let razem = 0;
  for await (const c of r.body ?? []) {
    razem += c.length;
    if (razem > maks) throw new BladZrodla(o.zrodlo, 'plik jest za duży', 413);
    czesci.push(c);
  }
  return Buffer.concat(czesci);
}

export const tekst = async (url: string, o: OpcjePobrania): Promise<string> =>
  (await pobierz(url, o)).dane.toString('utf8');

export async function json<T>(url: string, o: OpcjePobrania): Promise<T> {
  const t = await tekst(url, o);
  try {
    return JSON.parse(t) as T;
  } catch {
    throw new BladZrodla(o.zrodlo, 'odpowiedź w nieoczekiwanym formacie');
  }
}

/** Wynik źródła albo błąd słowami. Jedna martwa usługa nie może zatrzymać całej analizy. */
export type Proba<T> = { ok: true; dane: T } | { ok: false; blad: string };
export async function sprobuj<T>(p: Promise<T>): Promise<Proba<T>> {
  try {
    return { ok: true, dane: await p };
  } catch (e) {
    return { ok: false, blad: e instanceof Error ? e.message : String(e) };
  }
}

export const adres = (baza: string, p: Record<string, string | number>): string =>
  `${baza}${baza.includes('?') ? '&' : '?'}${Object.entries(p)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')}`;
