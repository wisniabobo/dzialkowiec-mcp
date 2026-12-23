import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          include: ['test/*.test.ts'],
          testTimeout: process.env.NAGRAJ ? 120_000 : 30_000,
          // Testy nie mają czytać ani zostawiać niczego w pamięci na dysku.
          env: { DZIALKOWIEC_PAMIEC: '' },
        },
      },
      // Testy na żywych usługach państwowych: osobno, bo zależą od sieci i cudzych serwerów.
      { test: { name: 'live', include: ['test/live/*.test.ts'], testTimeout: 60_000, retry: 1 } },
    ],
  },
});
