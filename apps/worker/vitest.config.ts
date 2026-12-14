import { defineConfig } from 'vitest/config';

// Base de dades pròpia: les proves de l'API i del worker poden córrer alhora.
process.env.TEST_DB_NAME = 'verifactu_worker_test';

export default defineConfig({
  test: {
    globalSetup: ['../api/test/global-setup.ts'],
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 60000,
    env: { TZ: 'Europe/Madrid', TEST_DB_NAME: 'verifactu_worker_test' },
  },
});
