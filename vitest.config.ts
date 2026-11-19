import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      exclude: [
        'src/**/*.test.ts',
        'src/**/*.bun-test.ts',
        'src/**/*.snapshot.ts',
        'src/**/*.fixtures.ts',
        'src/cli/test/**',
      ],
      include: ['src/**/*.ts'],
      provider: 'v8',
      reporter: ['text-summary', 'json-summary', 'lcov'],
      reportsDirectory: '.coverage',
      // Set just under the measured baseline; raise as gaps are closed.
      thresholds: {
        branches: 92,
        functions: 97,
        lines: 95,
        statements: 95,
      },
    },
  },
});
