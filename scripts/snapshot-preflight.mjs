import { readFile, statfs } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { setTimeout } from 'node:timers/promises';
import resources from '../src/data/resources.json' with { type: 'json' };

const keys = ['heavy', 'private_cars_1', 'history_1'];
const api = 'https://data.gov.il/api/3/action/resource_show';
const minimumFreeFraction = 0.3;

async function storageCapacity(path, statFilesystem) {
  const { bsize, blocks, bavail } = await statFilesystem(path);
  const volumeBytes = bsize * blocks;
  const availableBytes = bsize * bavail;
  return {
    volumeBytes,
    availableBytes,
    minimumFreeFraction,
    ready:
      volumeBytes > 0 && availableBytes >= minimumFreeFraction * volumeBytes,
  };
}

export async function preflight(
  { storage, previous, storageOnly = false },
  { fetcher = fetch, wait = setTimeout, statFilesystem = statfs } = {},
) {
  if (storageOnly && !storage)
    throw new Error('--storage-only requires a storage path.');
  const capacity = storage
    ? await storageCapacity(storage, statFilesystem)
    : undefined;
  const sources = [];
  if (!storageOnly) {
    for (const key of keys) {
      if (sources.length) await wait(800);
      const url = new URL(api);
      url.searchParams.set('id', resources[key].id);
      const item = { key, outcome: 'unavailable' };
      const started = performance.now();
      try {
        const result = await fetcher(url, {
          signal: AbortSignal.timeout(12000),
          redirect: 'error',
        });
        item.http = result.status;
        if (result.ok) {
          const body = await result.json();
          const revision = body.result?.last_modified;
          if (
            body.success === true &&
            body.result?.id === resources[key].id &&
            typeof revision === 'string' &&
            Number.isFinite(Date.parse(revision))
          ) {
            item.revision = revision;
            const prior = previous?.sources?.find(
              (source) => source.key === key,
            )?.revision;
            item.outcome = !prior
              ? 'no-baseline'
              : prior === revision
                ? 'unchanged'
                : 'changed';
          } else {
            item.outcome = 'revision-unknown';
          }
        }
      } catch (error) {
        item.outcome =
          error.name === 'TimeoutError' ? 'timeout' : 'request-error';
      }
      item.durationMs = Math.round(performance.now() - started);
      sources.push(item);
    }
  }
  return {
    report: {
      capturedAt: new Date().toISOString(),
      requests: sources.length,
      sources,
      storage: capacity,
    },
    complete: storageOnly
      ? capacity.ready
      : sources.every(({ revision }) => Boolean(revision)),
  };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      storage: { type: 'string' },
      baseline: { type: 'string' },
      'storage-only': { type: 'boolean' },
    },
  });
  if (values['storage-only'] && values.baseline)
    throw new Error('--storage-only does not use a source baseline.');
  const previous = values.baseline
    ? JSON.parse((await readFile(values.baseline, 'utf8')).trim())
    : undefined;
  const { report, complete } = await preflight({
    storage: values.storage,
    storageOnly: values['storage-only'],
    previous,
  });
  console.log(JSON.stringify(report));
  if (!complete) process.exitCode = 1;
}
