import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: [
      'tests/**/*.test.ts',
      'frontend/src/tests/**/*.test.ts',
      'backend/src/tests/**/*.test.ts',
    ],
    testTimeout: 15000,
  },
});
