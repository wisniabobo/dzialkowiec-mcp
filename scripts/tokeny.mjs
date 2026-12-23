// Ile kontekstu modelu zajmuje serwer: definicje narzędzi (w każdej rozmowie) i typowe odpowiedzi.
// Licznik o200k to przybliżenie; inne modele liczą podobnie, z różnicą do kilkunastu procent.
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { countTokens } from 'gpt-tokenizer/encoding/o200k_base';

const klient = new Client({ name: 'licznik', version: '1.0.0' });
await klient.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: [new URL('../dist/index.js', import.meta.url).pathname],
    stderr: 'ignore',
  }),
);
const { tools } = await klient.listTools();
const dlaModelu = tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
let razem = countTokens(klient.getInstructions() ?? '');
console.log(`instrukcje serwera`.padEnd(28), razem);
for (const t of dlaModelu) {
  const n = countTokens(JSON.stringify(t));
  razem += n;
  console.log(`definicja ${t.name}`.padEnd(28), n);
}
console.log('RAZEM na starcie'.padEnd(28), razem);

const dzialka = process.argv[2];
if (dzialka) {
  const limity = { intensywnosc: 1.5, wysokosc: 16, zabudowa_proc: 40, parking: 1.2 };
  for (const [name, args] of [
    ['analizuj_dzialke', { dzialka }],
    ['sprawdz_plan', { dzialka, rysunek: false }],
    ['policz_chlonnosc', { dzialka, ...limity }],
    ['sprawdz_zagrozenia', { dzialka }],
    ['transakcje_w_okolicy', { dzialka }],
  ]) {
    const w = await klient.callTool({ name, arguments: args }, { timeout: 90_000 });
    const tekst = w.content
      .filter((c) => c.type === 'text')
      .map((c) => c.text)
      .join('\n');
    console.log(
      `odpowiedź ${name}`.padEnd(28),
      countTokens(tekst),
      w._meta ? `(poza kontekstem: ${Math.round(JSON.stringify(w._meta).length / 1024)} KB geometrii)` : '',
    );
  }
}
await klient.close();
