import { defineConfig, devices } from '@playwright/test';

const baseURL = process.env.E2E_URL ?? 'http://localhost:3000';

// scripts/e2e.sh starts a demo for each project and sets E2E_URL.
export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: !!process.env.CI,
  retries: 0,
  // One database holds one planner, so parallel tests would be each other's conflicting tab.
  workers: 1,
  // Lets --shard divide single tests, not whole files.
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL, trace: 'retain-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } } },
  ],
});
