import { defineConfig } from '@playwright/test';
import base from './playwright.config.mjs';

export default defineConfig({
  ...base,
  // Visual goldens still run in the regular Chromium suite.
  testMatch: '**/source-resilience.spec.ts',
  outputDir: 'test-results/resilience',
  projects: [
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
