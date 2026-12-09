import { defineConfig } from '@playwright/test';
import base from './playwright.config.mjs';

export default defineConfig({
  ...base,
  // Cross-browser transport and report contracts; visual goldens and Chromium
  // screenshots/PDF behavior still run in the separate regular suite.
  testMatch: [
    '**/source-resilience.spec.ts',
    '**/report-model-link.spec.ts',
    '**/model-ownership-resource.spec.ts',
    '**/vehicle-evidence-announcement.spec.ts',
    '**/vehicle-identity-evidence.spec.ts',
  ],
  outputDir: 'test-results/resilience',
  projects: [
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
});
