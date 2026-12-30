import { defineConfig } from '@playwright/test'

// The mock gateway starts per test on a free port (see tests/fixture.ts).
const mobile = { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
export default defineConfig({
  testDir: 'tests',
  timeout: 40000,
  expect: { timeout: 8000 },
  workers: 2,
  reporter: 'line',
  outputDir: 'test-results',
  use: { screenshot: 'off', trace: 'off', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } },
  projects: [
    { name: 'phone', use: mobile, testIgnore: /tv\.spec/ },
    { name: 'desktop', use: { viewport: { width: 1440, height: 900 } }, testIgnore: /tv\.spec/ },
    { name: 'tv', use: { viewport: { width: 1920, height: 1080 } }, testMatch: /(tv|shots)\.spec/ },
  ],
})
