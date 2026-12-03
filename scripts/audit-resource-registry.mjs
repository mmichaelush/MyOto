import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { setTimeout } from 'node:timers/promises';

const registry = JSON.parse(
  await readFile(
    new URL('../src/data/resources.json', import.meta.url),
    'utf8',
  ),
);
const requested = process.argv.slice(2);
const showTotals = requested.includes('--totals');
const selected = requested.filter((arg) => arg !== '--totals');
if (selected.some((key) => !Object.hasOwn(registry, key))) {
  throw new Error('Use a resource key from src/data/resources.json.');
}
const keys = selected.length ? [...new Set(selected)] : Object.keys(registry);
const api = 'https://data.gov.il/api/3/action/';
const origin = 'https://mmichaelush.github.io';
const packages = new Map();

async function probe(action, parameters) {
  await setTimeout(800);
  const url = new URL(action, api);
  url.search = new URLSearchParams(parameters);
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(12000),
      headers: { Origin: origin },
    });
    const cors = response.headers.get('access-control-allow-origin');
    const status = response.status;
    if (!response.ok) return { status, outcome: 'http-error' };
    if (!response.headers.get('content-type')?.includes('json'))
      return { status, outcome: 'non-json' };
    const body = await response.json();
    if (body.success !== true || !body.result)
      return { status, outcome: 'api-error' };
    return {
      status,
      outcome: 'ok',
      cors: cors === '*' || cors === origin,
      result: body.result,
    };
  } catch (error) {
    return {
      outcome:
        error.name === 'TimeoutError' ? 'timeout' : 'transport-or-parse-error',
    };
  }
}

function statusOf({ status, outcome, cors }) {
  return { status, outcome, cors };
}

let partial = false;
for (const key of keys) {
  const { id, url } = registry[key];
  const meta = await probe('resource_show', { id });
  const packageId = meta.result?.package_id;
  if (packageId && !packages.has(packageId)) {
    packages.set(packageId, await probe('package_show', { id: packageId }));
  }
  const pack = packages.get(packageId);
  const data = await probe('datastore_search', {
    resource_id: id,
    limit: '0',
    include_total: String(showTotals),
  });
  const schema = Array.isArray(data.result?.fields)
    ? data.result.fields.map(({ id, type }) => ({ id, type }))
    : undefined;
  const row = {
    key,
    id,
    url,
    resource: statusOf(meta),
    metadataModified: meta.result?.metadata_modified,
    lastModified: meta.result?.last_modified,
    downloadFormat: meta.result?.format,
    downloadUrl: meta.result?.url?.startsWith('https://data.gov.il/')
      ? meta.result.url
      : undefined,
    packageId,
    package: pack ? statusOf(pack) : undefined,
    license: pack?.result?.license_id || undefined,
    datastore: statusOf(data),
    fields: schema,
    schemaSha256: schema
      ? createHash('sha256').update(JSON.stringify(schema)).digest('hex')
      : undefined,
    total: Number.isInteger(data.result?.total) ? data.result.total : undefined,
    totalQuality: Number.isInteger(data.result?.total)
      ? data.result.total_was_estimated === true
        ? 'estimated'
        : data.result.total_was_estimated === false
          ? 'reported-exact'
          : 'unspecified'
      : 'unavailable',
  };
  if (!schema || meta.outcome !== 'ok' || pack?.outcome !== 'ok')
    partial = true;
  // Emit metadata only. Never output the response records.
  console.log(JSON.stringify(row));
}
if (partial) process.exitCode = 1;
