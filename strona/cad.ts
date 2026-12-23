/** Przeglądarka DXF na stronie. Plik czyta ta sama funkcja, której używa narzędzie, i nic go nigdzie nie wysyła. */
import { czytajDxf } from '../src/cad/dxf.js';
import { type PodgladCad, panelCad } from '../src/ui/cad.js';

const pole = document.getElementById('pole') as HTMLElement;
let podglad: PodgladCad | null = null;

function blad(t: string): void {
  podglad?.usun();
  podglad = null;
  pole.innerHTML = '<p class="stan" role="alert"></p>';
  (pole.firstChild as HTMLElement).textContent = t;
}

function otworz(dane: Uint8Array): void {
  const komunikat = pokaz(dane);
  if (komunikat) blad(komunikat);
}

/** Rysuje plik albo mówi, dlaczego się nie da. */
function pokaz(dane: Uint8Array): string | undefined {
  // Pliki DWG i binarne DXF zaczynają się inaczej niż tekstowy DXF.
  const poczatek = new TextDecoder('latin1').decode(dane.subarray(0, 22));
  if (/^AC10\d\d/.test(poczatek)) return 'To plik DWG. Zapisz go jako DXF i spróbuj ponownie.';
  if (poczatek.startsWith('AutoCAD Binary DXF')) return 'To binarny DXF. Zapisz go jako zwykły (tekstowy) DXF.';
  try {
    const r = czytajDxf(dane);
    if (!r.elementy.length) return 'W pliku nie ma linii ani opisów, które umiem narysować.';
    podglad?.usun();
    podglad = panelCad(pole, r);
    return undefined;
  } catch (e) {
    return `Nie udało się odczytać pliku: ${(e as Error).message}`;
  }
}
const zPliku = async (p?: File | null) => p && otworz(new Uint8Array(await p.arrayBuffer()));

const wybor = document.getElementById('plik') as HTMLInputElement;
wybor.addEventListener('change', () => void zPliku(wybor.files?.[0]));
document.getElementById('przyklad')?.addEventListener('click', async () => {
  const r = await fetch('przyklady/krakow-zakret.dxf');
  otworz(new Uint8Array(await r.arrayBuffer()));
});
for (const z of ['dragover', 'dragleave', 'drop'] as const)
  document.addEventListener(z, (e) => {
    e.preventDefault();
    pole.classList.toggle('nad', z === 'dragover');
    if (z === 'drop') void zPliku(e.dataTransfer?.files[0]);
  });
