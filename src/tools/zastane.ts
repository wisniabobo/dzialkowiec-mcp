import type { StojacyBudynek } from '../engine/istniejace.js';
import { uzytkowa } from '../engine/pum.js';
import type { Chlonnosc } from '../engine/typy.js';
import { pl, proc } from './podpis.js';

/** Opis tego, co już stoi na działce: ten sam w rozmowie, w widoku 3D, w raporcie i na stronie. */

/** Jeden budynek w jednym zdaniu: co to jest, ile zajmuje i ile ma pięter. */
export const opisBudynku = (b: StojacyBudynek): string =>
  [
    `${b.opis}${b.zabytek ? ' (ZABYTEK na mapie topograficznej)' : ''}, ${pl(b.zabudowa)} m² zabudowy`,
    b.kondygnacje !== undefined
      ? `${b.kondygnacje} kond. nadziemne${b.podziemne ? ` i ${b.podziemne} podziemna` : ''}`
      : 'liczba kondygnacji nieznana',
    b.calkowita !== undefined && `ok. ${pl(b.calkowita)} m² powierzchni całkowitej`,
    b.uzytkowa !== undefined && `z tego ok. ${pl(b.uzytkowa)} m² mieszkalnej (szacunek)`,
    b.czesciowo && 'stoi też na sąsiedniej działce',
  ]
    .filter(Boolean)
    .join(', ');

/** To, co stoi, wobec wyniku: czy zostaje, ile zabiera z limitów i co dałaby inna decyzja. */
export function opisZastanych(c: Chlonnosc): string[] {
  const s = c.istniejace;
  if (!s) return [];
  const A = c.dzialka.powierzchnia;
  const [zostaja, znikaja] = [s.budynki.filter((b) => b.zostaje), s.budynki.filter((b) => !b.zostaje)];
  const nowy = c.warianty[0];
  const nazwy = (l: StojacyBudynek[]) =>
    l
      .slice(0, 4)
      .map((b) => `${b.opis} ${pl(b.zabudowa)} m²`)
      .join(', ') + (l.length > 4 ? ` i ${l.length - 4} innych` : '');
  const dzis = s.uzytkowa ? `, a dziś stoi ok. ${pl(s.uzytkowa)} m² mieszkalnej` : '';
  const wynik: string[] = [];
  if (zostaja.length)
    wynik.push(
      `Zostaje: ${nazwy(zostaja)}. Zabiera ${proc(s.zostaje.zabudowa / A)} działki i intensywność ${pl(s.zostaje.calkowita / A, 2)}${s.niepelne ? ' (co najmniej, bo nie znamy wszystkich kondygnacji)' : ''}; ${c.warianty.length ? 'warianty pokazują, co da się dobudować obok' : 'obok nic nowego się nie mieści'}.`,
    );
  const n = s.nadbudowa;
  if (n)
    wynik.push(
      n.dodatkowe
        ? `Nadbudowa: limity planu mieszczą jeszcze ${n.dodatkowe} kond. (ok. ${pl(n.calkowita)} m² powierzchni całkowitej, dalej zatrzymuje ${n.ogranicza}). Czy udźwigną to ściany i fundamenty, oceni konstruktor.`
        : `Nadbudowa: nie, budynek ma już ${n.stoi} kond., a plan zatrzymuje dalej ${n.ogranicza}.`,
    );
  if (znikaja.length) {
    const roznica = nowy ? uzytkowa(nowy.powierzchnie) - s.uzytkowa : 0;
    wynik.push(
      `Koncepcja zakłada rozbiórkę: ${nazwy(znikaja)}.${s.uzytkowa && nowy ? ` Dziś stoi ok. ${pl(s.uzytkowa)} m² powierzchni mieszkalnej, więc ${roznica >= 0 ? `przybywa ok. ${pl(roznica)}` : `ubywa ok. ${pl(-roznica)}`} m².` : ''}${znikaja.some((b) => b.zabytek) ? ' UWAGA: wśród nich jest budynek oznaczony jako zabytek, na rozbiórkę potrzebna zgoda konserwatora.' : ''}`,
    );
  }
  const r = s.drugi;
  if (r?.los === 'rozbiorka')
    wynik.push(
      r.uzytkowa
        ? `Po rozbiórce zmieściłoby się ok. ${pl(r.uzytkowa)} m² powierzchni użytkowej (${r.kondygnacje} kond.)${dzis}${s.uzytkowa > r.uzytkowa ? ', więc rozbiórka się nie opłaca' : ''}.`
        : `Po rozbiórce przy dzisiejszych odległościach nie zmieściłby się nowy budynek tego typu${dzis}.`,
    );
  if (r?.los === 'zostaja')
    wynik.push(
      r.uzytkowa
        ? `Gdyby to zostało, obok zmieściłoby się jeszcze ok. ${pl(r.uzytkowa)} m² powierzchni użytkowej.`
        : 'Gdyby to zostało, obok nic już się nie zmieści.',
    );
  return wynik;
}
