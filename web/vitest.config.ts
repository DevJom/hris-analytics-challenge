import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': process.cwd() } },
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
  },
});
