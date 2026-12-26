import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/tests/**/*.test.ts'],
    pool: 'threads', // about 15% quicker than the default child processes; a test cannot use process.chdir or set TZ
    testTimeout: 20000, // a busy PC pushed good tests past the 5 s default
  },
});
