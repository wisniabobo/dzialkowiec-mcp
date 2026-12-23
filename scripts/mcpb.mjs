// Pakuje serwer do jednego pliku .mcpb, który Claude Desktop instaluje po dwukrotnym kliknięciu,
// i do zwykłej paczki .tgz dla `npx`. Najpierw trzeba zbudować dist (robi to `npm run mcpb`).
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { initWasm, Resvg } from '@resvg/resvg-wasm';

const KORZEN = fileURLToPath(new URL('..', import.meta.url));
const paczka = JSON.parse(await readFile(join(KORZEN, 'package.json'), 'utf8'));
const cel = join(KORZEN, 'paczki');
await rm(cel, { recursive: true, force: true });
await mkdir(cel, { recursive: true });

// Lista narzędzi wprost z działającego serwera, żeby opis paczki nie rozjechał się z kodem.
const klient = new Client({ name: 'pakowanie', version: '1.0.0' });
await klient.connect(
  new StdioClientTransport({ command: process.execPath, args: [join(KORZEN, 'dist/index.js')], stderr: 'ignore' }),
);
const { tools } = await klient.listTools();
await klient.close();

const adres = paczka.repository.url.replace(/^git\+|\.git$/g, '');
const manifest = {
  manifest_version: '0.3',
  name: paczka.name,
  display_name: 'Działkowiec',
  version: paczka.version,
  description: paczka.description,
  long_description:
    'Sprawdza polskie działki tak, jak robi to architekt przed zakupem: plan miejscowy i ogólny, zagrożenia, chłonność (PUM) w kilku wariantach, koncepcja 3D, rysunek CAD i raport PDF. Dane pochodzą z publicznych rejestrów. Wynik jest wstępną koncepcją i wymaga sprawdzenia przez projektanta.',
  author: { name: 'Współtwórcy Działkowca', url: adres },
  repository: { type: 'git', url: `${adres}.git` },
  homepage: adres,
  documentation: `${adres}/blob/main/docs/POLACZENIE.md`,
  support: `${adres}/issues`,
  icon: 'ikona.png',
  license: paczka.license,
  keywords: paczka.keywords,
  server: {
    type: 'node',
    entry_point: 'dist/index.js',
    mcp_config: {
      command: 'node',
      // biome-ignore-start lint/suspicious/noTemplateCurlyInString: te znaczniki podstawia Claude Desktop
      args: ['${__dirname}/dist/index.js'],
      env: {
        DZIALKOWIEC_KATALOG: '${user_config.katalog}',
        DZIALKOWIEC_STOPKA_AI: '${user_config.wzmianka_o_ai}',
      },
    },
  },
  user_config: {
    katalog: {
      type: 'directory',
      title: 'Katalog na raporty',
      description: 'Tu trafią raporty PDF, modele 3D i rysunki CAD.',
      default: '${HOME}/Dzialkowiec',
      // biome-ignore-end lint/suspicious/noTemplateCurlyInString: koniec znaczników
      required: false,
    },
    wzmianka_o_ai: {
      type: 'boolean',
      title: 'Wzmianka o AI w plikach',
      description: 'Dopisek „Przygotowane z pomocą AI”. Prośba o sprawdzenie danych zostaje zawsze.',
      default: true,
      required: false,
    },
  },
  tools: tools.map(({ name, description }) => ({ name, description })),
  compatibility: { platforms: ['darwin', 'win32', 'linux'], runtimes: { node: paczka.engines.node } },
};

const robocza = await mkdtemp(join(tmpdir(), 'mcpb-'));
await cp(join(KORZEN, 'dist'), join(robocza, 'dist'), { recursive: true });
for (const p of ['LICENSE', 'NOTICE.md']) await cp(join(KORZEN, p), join(robocza, p));
await initWasm(await readFile(join(KORZEN, 'dist/zasoby/resvg.wasm')));
const ikona = new Resvg(await readFile(join(KORZEN, 'strona/ikona.svg'), 'utf8')).render().asPng();
await writeFile(join(robocza, 'ikona.png'), ikona);
await writeFile(join(robocza, 'manifest.json'), JSON.stringify(manifest, null, 2));

const mcpb = (...a) =>
  execFileSync('npx', ['--yes', '@anthropic-ai/mcpb@2.1.2', ...a], { stdio: 'inherit', cwd: robocza });
mcpb('validate', join(robocza, 'manifest.json'));
mcpb('pack', robocza, join(cel, `${paczka.name}.mcpb`));
await rm(robocza, { recursive: true, force: true });

execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', cel], { stdio: 'inherit', cwd: KORZEN });
await rename(join(cel, `${paczka.name}-${paczka.version}.tgz`), join(cel, `${paczka.name}.tgz`));
console.log(`Gotowe: paczki/${paczka.name}.mcpb i paczki/${paczka.name}.tgz`);
