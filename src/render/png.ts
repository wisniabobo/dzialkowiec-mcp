import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { zasob } from '../zasoby.js';

const CZCIONKI = [400, 500, 600].flatMap((w) => ['latin', 'latin-ext'].map((s) => `barlow-${s}-${w}.ttf`));
let gotowe: Promise<Uint8Array[]> | null = null;

/** Rasteryzator ładujemy dopiero przy pierwszym rysunku: moduł WASM waży ponad 2 MB. */
const przygotuj = () => {
  gotowe ??= (async () => {
    await initWasm(await zasob('resvg.wasm'));
    return Promise.all(CZCIONKI.map((n) => zasob(n)));
  })();
  return gotowe;
};

export async function svgNaPng(svg: string, szerokosc?: number): Promise<Buffer> {
  const fontBuffers = await przygotuj();
  const r = new Resvg(svg, {
    font: { fontBuffers, defaultFontFamily: 'Barlow' },
    ...(szerokosc ? { fitTo: { mode: 'width' as const, value: szerokosc } } : {}),
  });
  return Buffer.from(r.render().asPng());
}
