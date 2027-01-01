import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_URL ?? 'http://localhost:3000';

// Runs against the demo stack: docker compose up --build --wait
export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  retries: 0,
  // One database holds one planner, so parallel tests would be each other's conflicting tab.
  workers: 1,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } } },
  ],
});
