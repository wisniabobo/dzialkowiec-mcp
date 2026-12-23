// Test dymny zbudowanej paczki: uruchamia serwer wskazanym Node i czyta uchwałę z prawdziwego PDF-a.
//   node scripts/dymny.mjs [ścieżka do node]
// Potrzebny, bo biblioteki bywają nowsze niż Node użytkownika, a testy jednostkowe biegną na jednej wersji.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

const node = process.argv[2] ?? process.execPath;
const s = spawn(node, ['dist/index.js'], {
  stdio: ['pipe', 'pipe', 'inherit'],
  env: { ...process.env, DZIALKOWIEC_PAMIEC: '' },
});
const czeka = new Map();
createInterface({ input: s.stdout }).on('line', (l) => {
  const m = JSON.parse(l);
  czeka.get(m.id)?.(m);
});
let nr = 0;
const pytaj = (method, params) =>
  new Promise((ok, zle) => {
    const id = ++nr;
    czeka.set(id, (m) => (m.error ? zle(new Error(m.error.message)) : ok(m.result)));
    s.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
  });
const koniec = (kod, tekst) => {
  console.log(tekst);
  s.kill();
  process.exit(kod);
};
setTimeout(() => koniec(1, 'BŁĄD: brak odpowiedzi w 60 s'), 60_000);
try {
  await pytaj('initialize', {
    protocolVersion: '2025-06-18',
    capabilities: {},
    clientInfo: { name: 'dymny', version: '1' },
  });
  s.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
  const { tools } = await pytaj('tools/list', {});
  const w = await pytaj('tools/call', {
    name: 'czytaj_uchwale',
    arguments: { url: 'https://swarzedz.e-mapa.net/implementation/swarzedz/pln/pelna_tresc/165.pdf', symbol: '5MN' },
  });
  const t = w.content[0].text;
  if (w.isError || !/intensywność do/.test(t)) koniec(1, `BŁĄD: ${t.slice(0, 300)}`);
  koniec(0, `OK: ${tools.length} narzędzi, ${t.match(/Program odczytał[^.]*\./)?.[0].slice(0, 160)}`);
} catch (e) {
  koniec(1, `BŁĄD: ${e.message}`);
}
