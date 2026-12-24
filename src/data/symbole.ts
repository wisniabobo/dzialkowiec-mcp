/** Co znaczą symbole terenów w planach. Bez sieci i modułów Node, więc działa też w przeglądarce. */

/** Tereny, na których plan na ogół nie pozwala stawiać budynków. Od tego zależy, czy w ogóle warto liczyć PUM. */
const NIEBUDOWLANE: [RegExp, string][] = [
  [/^KDW/, 'droga wewnętrzna'],
  [/^(KD|KU|KX|KL|KZ|KG|KW|KP|KS|KR|KK|TK|CP)/, 'droga, ciąg pieszy, parking albo kolej'],
  [/^(ZL|LS)$/, 'las'],
  [/^ZC/, 'cmentarz'],
  [/^ZD/, 'ogrody działkowe'],
  [/^(ZP|ZN|ZE|ZI|ZW|Z$)/, 'zieleń'],
  [/^WS/, 'wody'],
  [/^R(N|Z)?$/, 'rola albo łąka'],
];
const litery = (s: string) => s.replace(/[^A-Za-z]/g, '').toUpperCase();

/** Co zwykle znaczy symbol, na którym się nie buduje; bez wartości, gdy teren wygląda na budowlany. */
export const niebudowlany = (symbol: string | undefined): string | undefined =>
  NIEBUDOWLANE.find(([r]) => r.test(litery(symbol ?? '')))?.[1];

/** Ulice i drogi wewnętrzne w planie: linia ich terenu jest granicą, od której liczy się zabudowę. */
export const drogaWPlanie = (symbol: string): boolean =>
  /^(KD|KU|KL|KZ|KG|KW|KJ|KPJ)/.test(litery(symbol)) && !/^(KDP(?!J)|KDR|KDK)/.test(litery(symbol));

/** Droga publiczna: jej terenu się nie zabuduje, a własność przechodzi z czasem na gminę. */
export const drogaPubliczna = (symbol: string): boolean =>
  drogaWPlanie(symbol) && !/^(KDW|KW|KPJ|KDPJ|KDX)/.test(litery(symbol));

/** „12 MW/U” i „12MW/U” to ten sam teren: urząd i uchwała różnie stawiają spacje, kropki i kreski. */
export const tenSamSymbol = (a: string | undefined, b: string | undefined): boolean => {
  const czysty = (s = '') => s.replace(/[^\dA-Za-z]/g, '').toUpperCase();
  return !!a && czysty(a) === czysty(b);
};
