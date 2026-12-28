import 'dotenv/config';
import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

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
    // Tests never touch Bunny, whatever .env says: files go to a local folder of their own.
    env: {
      DATABASE_URL: testUrl,
      NODE_ENV: 'test',
      STORAGE_DRIVER: 'local',
      STORAGE_LOCAL_DIR: '.storage-test',
      PAYMENTS_DRIVER: 'fake',
      PUSH_DRIVER: 'log',
    },
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 60000,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
