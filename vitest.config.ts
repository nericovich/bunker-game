import { defineConfig } from 'vitest/config';

// Отдельно от vite.config.ts: тестам не нужны плагины React и Tailwind
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
  },
});
