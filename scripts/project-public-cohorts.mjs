import { fileURLToPath } from 'node:url';
import { projectPublicSample } from '../src/domain/public-sample-buckets.ts';

const sourcePath = fileURLToPath(
  new URL('../src/data/cohorts.json', import.meta.url),
).replaceAll('\\', '/');

// Project the public aggregates before Vite turns this JSON into a module.
// The raw aggregate source stays unchanged, including when this same module
// is imported from a browser bundle (vehicle report mileage comparison).
export function publicCohortProjection() {
  return {
    name: 'myoto-public-cohort-projection',
    enforce: 'pre',
    transform(contents, id) {
      if (id.replaceAll('\\', '/').split('?')[0] !== sourcePath) return;
      const data = JSON.parse(contents);
      return JSON.stringify({
        ...data,
        cohorts: Object.fromEntries(
          Object.entries(data.cohorts).map(([key, sample]) => [
            key,
            projectPublicSample(sample),
          ]),
        ),
      });
    },
  };
}
