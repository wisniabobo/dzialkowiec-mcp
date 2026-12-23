import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { describe, expect, it } from 'vitest';

/** Uruchamia zbudowaną paczkę, czyli dokładnie to, co dostaje użytkownik, a nie źródła. */
const PLIK = new URL('../dist/index.js', import.meta.url).pathname;

describe('zbudowana paczka', () => {
  it('startuje przez stdio i przedstawia narzędzia', async () => {
    expect(existsSync(PLIK)).toBe(true);
    const klient = new Client({ name: 'test', version: '1.0.0' });
    await klient.connect(new StdioClientTransport({ command: process.execPath, args: [PLIK] }));
    const { tools } = await klient.listTools();
    expect(tools.length).toBeGreaterThanOrEqual(7);
    expect(tools.map((t) => t.name)).toContain('policz_chlonnosc');
    await klient.close();
  });

  it('działa przeniesiona w inne miejsce, bez package.json i node_modules', async () => {
    const katalog = mkdtempSync(join(tmpdir(), 'dzialkowiec-'));
    cpSync(new URL('../dist', import.meta.url).pathname, join(katalog, 'dist'), { recursive: true });
    const klient = new Client({ name: 'test', version: '1.0.0' });
    await klient.connect(
      new StdioClientTransport({ command: process.execPath, args: [join(katalog, 'dist/index.js')], cwd: katalog }),
    );
    const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(klient.getServerVersion()?.version).toBe(version);
    await klient.close();
    rmSync(katalog, { recursive: true, force: true });
  });

  it('--pomoc nie uruchamia serwera i kończy się sukcesem', async () => {
    const p = spawn(process.execPath, [PLIK, '--pomoc']);
    const kod = await new Promise((ok) => p.on('exit', ok));
    expect(kod).toBe(0);
  });
});
