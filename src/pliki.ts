import { randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join, normalize, sep } from 'node:path';

const DOBA = 24 * 60 * 60_000;
const MAKS_RAPORTOW = 300;

/** Raporty z rozmowy przez HTTP leżą na dysku przez dobę pod adresem nie do odgadnięcia; widzą je wszystkie procesy. */
export class Schowek {
  private katalog: string;
  constructor(katalog = join(process.env.DZIALKOWIEC_PAMIEC || tmpdir(), 'dzialkowiec-raporty')) {
    this.katalog = katalog;
  }
  async dodaj(pliki: { nazwa: string; dane: Buffer }[]): Promise<string> {
    const klucz = randomBytes(18).toString('base64url');
    const cel = join(this.katalog, klucz);
    await mkdir(cel, { recursive: true, mode: 0o700 });
    await Promise.all(pliki.map((p) => writeFile(join(cel, basename(p.nazwa)), p.dane, { mode: 0o600 })));
    void this.posprzataj().catch(() => undefined);
    return klucz;
  }
  async wez(klucz: string, nazwa: string): Promise<Buffer | null> {
    if (!/^[\w-]{20,}$/.test(klucz) || basename(nazwa) !== nazwa || nazwa.startsWith('.')) return null;
    const p = join(this.katalog, klucz, nazwa);
    try {
      return Date.now() - (await stat(p)).mtimeMs < DOBA ? await readFile(p) : null;
    } catch {
      return null;
    }
  }
  private async posprzataj(): Promise<void> {
    const wpisy = await Promise.all(
      (await readdir(this.katalog)).map(async (n) => ({ n, t: (await stat(join(this.katalog, n))).mtimeMs })),
    );
    wpisy.sort((a, b) => b.t - a.t);
    await Promise.all(
      wpisy
        .filter((w, i) => i >= MAKS_RAPORTOW || Date.now() - w.t > DOBA)
        .map((w) => rm(join(this.katalog, w.n), { recursive: true, force: true })),
    );
  }
}

export const TYPY: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.dxf': 'image/vnd.dxf',
  '.ifc': 'application/x-step',
  '.glb': 'model/gltf-binary',
  '.geojson': 'application/geo+json',
};

/** Pliki strony. Lista powstaje raz przy starcie, więc adres z zewnątrz nigdy nie staje się ścieżką na dysku. */
export async function spisStrony(katalog: string): Promise<Map<string, { plik: string; typ: string }>> {
  const spis = new Map<string, { plik: string; typ: string }>();
  const wpisy = await readdir(katalog, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const w of wpisy) {
    const typ = TYPY[extname(w.name)];
    if (!w.isFile() || !typ || w.name.startsWith('.')) continue;
    const plik = join(w.parentPath, w.name);
    const adres = `/${normalize(plik).slice(normalize(katalog).length).split(sep).filter(Boolean).join('/')}`;
    spis.set(adres, { plik, typ });
    if (adres.endsWith('/index.html')) spis.set(adres.slice(0, -'index.html'.length), { plik, typ });
    else if (adres.endsWith('.html')) spis.set(adres.slice(0, -'.html'.length), { plik, typ });
  }
  return spis;
}
