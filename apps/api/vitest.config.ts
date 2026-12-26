import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.spec.ts', 'src/**/*.spec.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 20000,
  },
  plugins: [swc.vite({ module: { type: 'es6' } })],
});
