import 'dotenv/config';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';
import { testWorkers } from './test/helpers/workers.js';

// Tests only ever run against a database whose name ends in "_test".
const testUrl = process.env.TEST_DATABASE_URL;
if (!testUrl) throw new Error('TEST_DATABASE_URL is not set (see apps/api/.env.example)');
const dbName = new URL(testUrl).pathname.replace(/^\//, '');
if (!dbName.endsWith('_test')) {
  throw new Error(`Refusing to run tests: database "${dbName}" does not end in "_test"`);
}

export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts', 'src/**/*.spec.ts'],
    environment: 'node',
    globalSetup: ['test/helpers/global-setup.ts'],
    // Each worker runs on its own database, Redis prefix and folder (test/helpers/workers.ts).
    setupFiles: ['test/helpers/worker-env.ts'],
    // Tests use a local folder of their own, whatever .env says; the s3 tests switch to the
    // local Garage themselves (test/helpers/local-s3.ts). Never R2.
    env: {
      DATABASE_URL: testUrl,
      NODE_ENV: 'test',
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: '.storage-test', // per worker: .storage-test/w{n} (worker-env.ts)
      PAYMENTS_DRIVER: 'fake',
      PUSH_DRIVER: 'log',
    },
    pool: 'forks',
    maxWorkers: testWorkers(),
    minWorkers: 1,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
