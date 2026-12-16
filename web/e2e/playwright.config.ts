import { defineConfig, devices } from '@playwright/test';

const { E2E_PORT = '' } = process.env;
const port = E2E_PORT || '8080';

export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  reporter: process.env['CI']
    ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report' }]]
    : 'list',
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      outputDir: './test-results/chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'firefox',
      outputDir: './test-results/firefox',
      use: { ...devices['Desktop Firefox'], headless: process.platform !== 'linux' },
    },
    {
      name: 'webkit',
      timeout: 60_000,
      outputDir: './test-results/webkit',
      use: { ...devices['Desktop Safari'] },
    },
  ],
  webServer: {
    command: './bin/srpg-web',
    cwd: '../..',
    url: `http://localhost:${port}/api/health`,
    env: { ...process.env, PORT: port, INSECURE_COOKIES: '1' },
    reuseExistingServer: false,
  },
});
