import { defineConfig, devices } from '@playwright/test';

const { E2E_PORT = '' } = process.env;
const port = E2E_PORT || '8080';

export default defineConfig({
  testDir: '.',
  outputDir: './test-results',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  webServer: {
    command: './bin/srpg-web',
    cwd: '../..',
    url: `http://localhost:${port}/api/health`,
    env: { ...process.env, PORT: port },
    reuseExistingServer: false,
  },
});
