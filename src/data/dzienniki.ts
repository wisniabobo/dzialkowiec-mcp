/**
 * Uchwała z planem obowiązuje w brzmieniu ogłoszonym w dzienniku urzędowym województwa. Strony gmin mieszają ją
 * z projektami i załącznikami, a dziennik ma tylko tekst ostateczny, więc gdy znamy rok i pozycję, sięgamy tam.
 */
const DZIENNIKI: [RegExp, string][] = [
  [/^dolnośl/i, 'https://edzienniki.duw.pl/WDU_D'],
  [/^kuj/i, 'https://edzienniki.bydgoszcz.uw.gov.pl/WDU_C'],
  [/^lubel/i, 'https://edziennik.lublin.uw.gov.pl/WDU_L'],
  [/^mał/i, 'https://edziennik.malopolska.uw.gov.pl/WDU_K'],
  [/^maz/i, 'https://edziennik.mazowieckie.pl/WDU_W'],
  [/^opol/i, 'https://duwo.opole.uw.gov.pl/WDU_O'],
  [/^podk/i, 'https://edziennik.rzeszow.uw.gov.pl/WDU_R'],
  [/^podl/i, 'https://edziennik.bialystok.uw.gov.pl/WDU_B'],
  [/^śl/i, 'https://dzienniki.slask.eu/WDU_S'],
  [/^święt/i, 'https://edziennik.kielce.uw.gov.pl/WDU_T'],
  [/^warm/i, 'https://edzienniki.olsztyn.uw.gov.pl/WDU_N'],
  [/^wielkop/i, 'https://edziennik.poznan.uw.gov.pl/WDU_P'],
  [/^zach/i, 'https://e-dziennik.szczecin.uw.gov.pl/WDU_Z'],
];
/** Od tego roku dzienniki wydaje się elektronicznie, z numeracją samych pozycji w roku. */
const PIERWSZY_ROK = 2012;

/** „Dz. Urz. Woj. Małopolskiego z dnia 3 czerwca 2019 r., poz. 4269” → adres ogłoszonej uchwały. */
export function adresyDziennika(tekst: string): string[] {
  const wynik: string[] = [];
  const wzmianka =
    /Dz(?:iennik\p{L}*|\.)\s*Urz(?:ędow\p{L}*|\.)\s*Woj(?:ewództwa|\.)\s*(\p{L}+)(?:\s*-\s*\p{L}+)?\.?([^;()]{0,90}?)poz(?:\.|ycj\p{L}*)\s*(\d{1,5})([^;()]{0,40})/giu;
  for (const [, nazwa = '', przed = '', pozycja, po = ''] of tekst.replace(/\s+/g, ' ').matchAll(wzmianka)) {
    const baza = DZIENNIKI.find(([r]) => r.test(nazwa))?.[1];
    const rok = Number(/(?:19|20)\d{2}/.exec(przed)?.[0] ?? /(?:19|20)\d{2}/.exec(po)?.[0]);
    if (!baza || !(rok >= PIERWSZY_ROK) || rok > new Date().getFullYear()) continue;
    const url = `${baza}/${rok}/${pozycja}/akt.pdf`;
    if (!wynik.includes(url)) wynik.push(url);
  }
  return wynik;
}

/** Z pól rejestru: „Dziennik Urzędowy Woj. Mazowieckiego” i „… 2018.10157” albo „… z 2018 r. poz. 10157”. */
export function adresZRejestru(dziennik: string, numer: string): string | undefined {
  const krotki = numer.match(/\b(20\d{2})[./](\d{1,5})\b/);
  return adresyDziennika(krotki ? `${dziennik} z ${krotki[1]} r. poz. ${krotki[2]}` : numer)[0];
}

/** Strona aktu w dzienniku to pusty szkielet, który wypełnia dopiero przeglądarka. Plik leży obok, pod stałym adresem. */
export function plikZeStronyDziennika(url: string): string | undefined {
  const m = /^https?:\/\/([^/]+)\/(?:#\/)?legalact\/(\d{4})\/(\d{1,5})(?:\/|$)/i.exec(url);
  const baza = DZIENNIKI.find(([, b]) => new URL(b).host === m?.[1]?.toLowerCase())?.[1];
  return m && baza ? `${baza}/${m[2]}/${Number(m[3])}/akt.pdf` : undefined;
}

/**
 * Projekt uchwały wygląda jak uchwała, ale nie obowiązuje i bywa zmieniony przed głosowaniem. Uchwała ma numer
 * („XVI/312/19”), projekt ma kropki w jego miejscu albo stoi za zarządzeniem o skierowaniu pod obrady.
 */
export function czyProjekt(tekst: string): boolean {
  const p = tekst.slice(0, 3000).replace(/\s+/g, ' ');
  const zarzadzenie = p.search(/zarządzenie\s+nr/i);
  const numer = p.search(/uchwał\p{L}*[^\p{L}\d]{1,12}nr\s+[IVXLCDM\d]+\s*[/.-]\s*[\dA-Z]/iu);
  if (numer >= 0 && (zarzadzenie < 0 || numer < zarzadzenie)) return false;
  return /projekt\p{L}*\s+(uchwał|miejscowego planu|planu miejscowego|ustaleń|zmiany)|pod obrady|do [^.]{0,40}wyłożenia|autopoprawk/iu.test(
    p,
  );
}
