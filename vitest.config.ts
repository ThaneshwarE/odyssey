import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // Integration suites share one migrated database and seed rolled-back fixtures.
  test: { include: ['tests/**/*.test.ts', 'tests/**/*.integration.ts'], fileParallelism: false, testTimeout: 10000 },
})
