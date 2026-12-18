import { defineConfig, devices } from '@playwright/test';

/** Runs against an already-running stack: API on :4000, web on :3000, Mailpit on :8025. See README. */
export default defineConfig({
  testDir: './specs',
  globalSetup: './global-setup.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  outputDir: './test-results',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000',
    channel: process.env.E2E_CHROME_CHANNEL ?? 'chrome',
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chrome',
      use: { ...devices['Desktop Chrome'], channel: process.env.E2E_CHROME_CHANNEL ?? 'chrome' },
    },
  ],
});
