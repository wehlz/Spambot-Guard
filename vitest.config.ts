import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // Detection tests are pure; DOM-dependent files opt in with
    // `// @vitest-environment happy-dom` at the top.
    environment: 'node',
  },
});
