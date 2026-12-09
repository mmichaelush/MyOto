import { defineConfig } from 'astro/config';
import { publicCohortProjection } from './scripts/project-public-cohorts.mjs';

export default defineConfig({
  site: 'https://mmichaelush.github.io',
  base: process.env.MYOTO_BASE ?? '/MyOto',
  trailingSlash: 'always',
  output: 'static',
  vite: { plugins: [publicCohortProjection()] },
  devToolbar: { enabled: false },
  build: { concurrency: 6, inlineStylesheets: 'never' },
});
