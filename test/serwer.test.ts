import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client';
import { createMcpHandler } from '@modelcontextprotocol/server';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Scena } from '../src/render/scena.js';
import { utworzSerwer, WIDOK } from '../src/server.js';
import { ZASTRZEZENIE } from '../src/tools/tekst.js';
import { uzyjNagran } from './nagrania.js';

const DZIALKA = '126104_9.0045.1/111';
uzyjNagran('krakow');

const zapisane: { nazwa: string; dane: Buffer }[] = [];
const serwer = createMcpHandler(() =>
  utworzSerwer({
    zapisz: async (_, pliki) => {
      zapisane.push(...pliki);
      return pliki.map((p) => ({ nazwa: p.nazwa, uri: `file:///tmp/${p.nazwa}`, mime: p.mime }));
    },
  }),
);
const klient = new Client({ name: 'test', version: '1.0.0' });
type Tresc = { type: string; text?: string; data?: string };
const wolaj = async (name: string, args: Record<string, unknown>) => {
  const w = await klient.callTool({ name, arguments: args });
  const tresc = w.content as Tresc[];
  return { ...w, tresc, tekst: tresc.find((c) => c.type === 'text')?.text ?? '' };
};

beforeAll(async () => {
  await klient.connect(
    new StreamableHTTPClientTransport(new URL('http://test/mcp'), {
      fetch: (u, i) => serwer.fetch(new Request(u as string, i)),
    }),
  );
});
afterAll(async () => {
  await klient.close();
  await serwer.close();
});

describe('serwer MCP', () => {
  it('przedstawia się i daje modelowi wskazówki z zastrzeżeniem o AI', () => {
    expect(klient.getServerVersion()?.name).toBe('dzialkowiec');
    expect(klient.getInstructions()).toContain('Przygotowane z pomocą AI');
  });

  it('udostępnia narzędzia, widok 3D i prompt', async () => {
    const { tools } = await klient.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      'analizuj_dzialke',
      'czytaj_uchwale',
      'policz_chlonnosc',
      'przygotuj_raport',
      'sprawdz_plan',
      'sprawdz_zagrozenia',
      'transakcje_w_okolicy',
    ]);
    for (const t of tools) expect(t.annotations?.destructiveHint ?? false, t.name).toBe(false);
    const { contents } = await klient.readResource({ uri: WIDOK });
    expect(contents[0]?.mimeType).toBe('text/html;profile=mcp-app');
    expect(String((contents[0] as { text?: string }).text)).toContain('<main id="arkusz"');
    expect((await klient.listPrompts()).prompts.map((p) => p.name)).toEqual(['analiza_dzialki']);
  });

  it('analiza: brak planu ogólnego jest nazwany przeszkodą, a nie pominięty', async () => {
    const { tekst } = await wolaj('analizuj_dzialke', { dzialka: DZIALKA });
    expect(tekst).toContain('Kraków');
    expect(tekst).toMatch(/Powierzchnia 26\d\d m²/);
    expect(tekst).toContain('1 września 2026');
    expect(tekst).toContain('UWAGA Sieci na działce');
    expect(tekst).toContain('Tego narzędzie nie sprawdza: księga wieczysta');
  });

  it('chłonność: liczby w odpowiedzi zgadzają się ze sceną 3D', async () => {
    const w = await wolaj('policz_chlonnosc', {
      dzialka: DZIALKA,
      intensywnosc: 1.5,
      wysokosc: 16,
      zabudowa_proc: 40,
      parking: 1.2,
    });
    const scena = (w._meta as { scena: Scena }).scena;
    expect(scena.warianty.length).toBeGreaterThanOrEqual(2);
    const v = scena.warianty[0];
    expect(w.tekst).toContain(`PUM ${v?.pum} m²`);
    expect(v?.intensywnosc).toBeLessThanOrEqual(1.5);
    expect(v?.wysokosc).toBeLessThanOrEqual(16);
    expect(scena.zastrzezenie).toBe(ZASTRZEZENIE);
    // Geometria nie może trafić do kontekstu modelu.
    expect(w.tekst.length).toBeLessThan(3500);
    expect(w.structuredContent).toBeUndefined();
  });

  it('raport: komplet plików, zastrzeżenie w każdym dokumencie, zero nazwisk notariuszy', async () => {
    const a = await wolaj('policz_chlonnosc', {
      dzialka: DZIALKA,
      intensywnosc: 1.5,
      wysokosc: 16,
      zabudowa_proc: 40,
      parking: 1.2,
    });
    const id = a.tekst.match(/analiza (\w{6})/)?.[1];
    const r = await wolaj('przygotuj_raport', { analiza: id, wniosek: 'Test <script>alert(1)</script>' });
    expect(r.isError).toBeFalsy();
    const plik = (n: string) => zapisane.find((p) => p.nazwa === n)?.dane.toString('latin1') ?? '';
    const html = zapisane.find((p) => p.nazwa === 'raport.html')?.dane.toString('utf8') ?? '';
    expect(zapisane.map((p) => p.nazwa).sort()).toEqual([
      'koncepcja.dxf',
      'koncepcja.geojson',
      'koncepcja.glb',
      'koncepcja.ifc',
      'model-3d.html',
      'raport.html',
      'zestawienie.csv',
    ]);
    expect(html).toContain(ZASTRZEZENIE);
    expect(html).not.toContain('<script>alert');
    expect(plik('koncepcja.ifc')).toContain("FILE_SCHEMA(('IFC4'))");
    expect(plik('koncepcja.dxf')).toContain('AC1009');
    expect(plik('koncepcja.glb').startsWith('glTF')).toBe(true);
  });

  it('błędy są zrozumiałe i nie zrywają rozmowy', async () => {
    const r = await wolaj('przygotuj_raport', { analiza: 'nieznana' });
    expect(r.isError).toBe(true);
    expect(r.tekst).toContain('policz_chlonnosc');
    const u = await wolaj('czytaj_uchwale', { url: 'http://169.254.169.254/latest/meta-data' });
    expect(u.isError).toBe(true);
    expect(u.tekst).toContain('publicznego internetu');
  });
});
