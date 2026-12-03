import { readFile, statfs } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { setTimeout } from 'node:timers/promises';
import resources from '../src/data/resources.json' with { type: 'json' };

const { values } = parseArgs({
  options: {
    storage: { type: 'string' },
    baseline: { type: 'string' },
  },
});
const previous = values.baseline
  ? JSON.parse((await readFile(values.baseline, 'utf8')).trim())
  : undefined;
const keys = ['heavy', 'private_cars_1', 'history_1'];
const api = 'https://data.gov.il/api/3/action/resource_show';
const sources = [];
for (const key of keys) {
  if (sources.length) await setTimeout(800);
  const url = new URL(api);
  url.searchParams.set('id', resources[key].id);
  const item = { key, outcome: 'unavailable' };
  const started = performance.now();
  try {
    const result = await fetch(url, {
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    });
    item.http = result.status;
    if (result.ok) {
      const body = await result.json();
      const revision = body.result?.last_modified;
      if (
        body.success &&
        typeof revision === 'string' &&
        Number.isFinite(Date.parse(revision))
      ) {
        item.revision = revision;
        const prior = previous?.sources?.find(
          (source) => source.key === key,
        )?.revision;
        item.outcome = prior
          ? prior === revision
            ? 'unchanged'
            : 'changed'
          : 'no-baseline';
      } else {
        item.outcome = 'revision-unknown';
      }
    }
  } catch (error) {
    item.outcome = error.name === 'TimeoutError' ? 'timeout' : 'request-error';
  }
  item.durationMs = Math.round(performance.now() - started);
  sources.push(item);
}
const report = {
  capturedAt: new Date().toISOString(),
  requests: sources.length,
  sources,
};
if (values.storage) {
  const { bsize, blocks, bavail } = await statfs(values.storage);
  report.storage = {
    volumeBytes: bsize * blocks,
    availableBytes: bsize * bavail,
  };
}
console.log(JSON.stringify(report));
if (sources.some(({ revision }) => !revision)) process.exitCode = 1;
