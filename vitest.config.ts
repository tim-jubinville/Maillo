import { defineConfig } from 'vitest/config';

// Tests run the real store and Gmail code against a fake Gmail (tests/fakeGmail.ts), without a browser.
export default defineConfig({
  define: {
    __APP_VERSION__: '"test"',
    __BUILD_TIME__: '""',
    __DEMO_BUILD__: 'false',
    __NATIVE_BUILD__: 'false'
  },
  test: { environment: 'happy-dom', include: ['tests/**/*.test.ts'], testTimeout: 15_000 }
});
