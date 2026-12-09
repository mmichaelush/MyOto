import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import {
  contractFor,
  createSourceClient,
  publicDownload,
  registry,
} from './source-audit-client.mjs';

function statusOf({ status, outcome, cors, attempts, waitMs }) {
  return { status, outcome, cors, attempts, waitMs };
}

function schemaOf(fields) {
  if (
    !Array.isArray(fields) ||
    !fields.length ||
    !fields.every(
      (field) =>
        typeof field?.id === 'string' &&
        field.id.trim() &&
        typeof field.type === 'string' &&
        field.type.trim(),
    ) ||
    new Set(fields.map((field) => field.id)).size !== fields.length
  )
    return;
  return fields.map(({ id, type }) => ({ id, type }));
}

function compareSchema(current, reference) {
  const present = new Map(current.map(({ id, type }) => [id, type]));
  const expected = new Map(reference.map(({ id, type }) => [id, type]));
  return {
    missing: [...expected.keys()].filter((id) => !present.has(id)),
    typeChanged: [...expected]
      .filter(([id, type]) => present.has(id) && present.get(id) !== type)
      .map(([id, expected]) => ({ id, expected, actual: present.get(id) })),
    added: [...present.keys()].filter((id) => !expected.has(id)),
  };
}

function fieldCheck(key, id, data, baseline) {
  const contract = contractFor(key);
  const cors = {
    required: contract.corsRequired,
    status:
      data.outcome !== 'ok' ? 'unverified' : data.cors ? 'allowed' : 'missing',
  };
  const schema = schemaOf(data.result?.fields);
  const result = { datastore: statusOf(data), cors, status: 'partial' };
  const records = data.result?.records;
  if (!Array.isArray(records) || records.length !== 0) {
    result.zeroLimitRows = Array.isArray(records)
      ? 'unexpected-records'
      : 'invalid-envelope';
    return result;
  }
  if (!schema) return result;

  const expected = compareSchema(
    schema,
    Object.entries(contract.fields).map(([id, type]) => ({ id, type })),
  );
  result.contract = {
    missing: expected.missing,
    typeChanged: expected.typeChanged,
  };
  const previous = baseline?.get(key);
  const priorFields =
    previous?.id === id ? schemaOf(previous.fields) : undefined;
  result.baseline = {
    status: !baseline
      ? 'not-requested'
      : !priorFields
        ? 'missing'
        : 'unchanged',
  };
  if (priorFields) {
    const changes = compareSchema(schema, priorFields);
    const orderChanged =
      priorFields.map(({ id }) => id).join('\0') !==
      schema.map(({ id }) => id).join('\0');
    result.baseline = {
      status:
        Object.values(changes).some(({ length }) => length) || orderChanged
          ? 'changed'
          : 'unchanged',
      ...changes,
      orderChanged,
    };
  }
  result.fields = schema;
  result.schemaSha256 = createHash('sha256')
    .update(JSON.stringify(schema))
    .digest('hex');
  const identified = data.result?.resource_id === id;
  if (
    identified &&
    data.outcome === 'ok' &&
    (!cors.required || data.cors) &&
    !expected.missing.length &&
    !expected.typeChanged.length &&
    (!baseline || result.baseline.status === 'unchanged')
  )
    result.status = 'ok';
  return result;
}

function coverageOf(data, id, requested) {
  if (!requested) return { status: 'not-checked' };
  const { total, total_was_estimated: estimated } = data.result ?? {};
  if (
    data.result?.resource_id !== id ||
    !Number.isSafeInteger(total) ||
    total < 0
  )
    return { status: 'unavailable' };
  return {
    status: 'provider-row-count',
    total,
    quality:
      estimated === true
        ? 'estimated'
        : estimated === false
          ? 'reported-exact'
          : 'unspecified',
  };
}

function expectedPackageSlug(rawUrl, id) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return undefined;
  }
  if (
    url.origin !== 'https://data.gov.il' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return undefined;
  const parts =
    /^\/he\/datasets\/ministry_of_transport\/([a-z0-9_-]+)\/([0-9a-f-]{36})$/.exec(
      url.pathname,
    );
  return parts?.[2] === id ? parts[1] : undefined;
}

function packageEvidence(slug, id, meta, packageId, pack) {
  if (!slug) return 'invalid-configured-source-url';
  if (meta.outcome !== 'ok') return 'resource-metadata-unavailable';
  if (!packageId) return 'resource-package-link-missing';
  if (pack?.outcome !== 'ok' || !pack.result)
    return 'package-metadata-unavailable';
  if (pack.result.id !== packageId || pack.result.name !== slug)
    return 'unexpected-package';
  if (!Array.isArray(pack.result.resources))
    return 'package-membership-unavailable';
  const members = pack.result.resources.filter((member) => member?.id === id);
  if (!members.length) return 'resource-not-in-package';
  if (members.length !== 1) return 'duplicate-package-membership';
  if (members[0].package_id != null && members[0].package_id !== packageId)
    return 'contradictory-package-membership';
  return 'verified';
}

export async function auditRegistry({
  keys = Object.keys(registry),
  showTotals = false,
  checkDownloads = false,
  baseline,
  client = createSourceClient(),
  emit = (row) => console.log(JSON.stringify(row)),
} = {}) {
  const packages = new Map();
  let partial = false;
  for (const key of new Set(keys)) {
    if (!Object.hasOwn(registry, key))
      throw new Error('Use a resource key from src/data/resources.json.');
    const { id, url } = registry[key];
    const expectedSlug = expectedPackageSlug(url, id);
    const meta = await client.probe('resource_show', { id });
    const packageId =
      meta.result?.id === id && typeof meta.result.package_id === 'string'
        ? meta.result.package_id
        : undefined;
    if (packageId && !packages.has(packageId))
      packages.set(
        packageId,
        await client.probe('package_show', { id: packageId }),
      );
    const pack = packages.get(packageId);
    const membership = packageEvidence(expectedSlug, id, meta, packageId, pack);
    const metaStatus = membership === 'verified' ? 'ok' : 'partial';
    const data = await client.probe('datastore_search', {
      resource_id: id,
      limit: '0',
      include_total: String(showTotals),
    });
    const fields = fieldCheck(key, id, data, baseline);
    const advertised =
      meta.result?.id === id ? publicDownload(meta.result.url) : undefined;
    const download = {
      status: checkDownloads ? 'unavailable' : 'not-checked',
      advertisedUrl: advertised
        ? advertised.origin + advertised.pathname
        : undefined,
      format: meta.result?.format,
    };
    if (checkDownloads && advertised) {
      download.head = await client.download(advertised);
      download.status =
        download.head.outcome === 'ok' ? 'reachable-by-head' : 'unavailable';
    }
    const coverage = coverageOf(data, id, showTotals);
    const complete =
      metaStatus === 'ok' &&
      fields.status === 'ok' &&
      (!showTotals || coverage.status === 'provider-row-count') &&
      (!checkDownloads || download.status === 'reachable-by-head');
    if (!complete) partial = true;
    emit({
      key,
      id,
      url,
      status: complete ? 'ok' : 'partial',
      metadata: {
        status: metaStatus,
        expectedPackageSlug: expectedSlug,
        membership,
        resource: statusOf(meta),
        package: pack && statusOf(pack),
        packageId,
        metadataModified: meta.result?.metadata_modified,
        lastModified: meta.result?.last_modified,
        license:
          membership === 'verified' ? pack?.result?.license_id : undefined,
      },
      fieldContract: fields,
      values: { status: 'not-checked' },
      coverage,
      download,
    });
  }
  return partial ? 1 : 0;
}

export function parseBaseline(bytes) {
  const encoding =
    bytes[0] === 0xff && bytes[1] === 0xfe
      ? 'utf-16le'
      : bytes[0] === 0xfe && bytes[1] === 0xff
        ? 'utf-16be'
        : 'utf-8';
  const lines = new TextDecoder(encoding, { fatal: true })
    .decode(bytes)
    .split(/\r?\n/);
  const previous = new Map();
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (!Object.hasOwn(registry, row.key) || previous.has(row.key))
        throw new Error();
      previous.set(row.key, {
        id: row.id,
        fields: row.fieldContract?.fields ?? row.fields,
      });
    } catch {
      throw new Error(`Invalid registry baseline at line ${index + 1}.`);
    }
  }
  return previous;
}

async function main(args) {
  const keys = [];
  const options = {};
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '--totals') options.showTotals = true;
    else if (arg === '--downloads') options.checkDownloads = true;
    else if (arg === '--baseline') {
      const file = args[++index];
      if (!file || file.startsWith('--'))
        throw new Error('--baseline requires a JSONL path.');
      options.baseline = parseBaseline(await readFile(file));
    } else if (Object.hasOwn(registry, arg)) keys.push(arg);
    else
      throw new Error(
        'Use resource keys from src/data/resources.json or supported audit flags.',
      );
  }
  process.exitCode = await auditRegistry({
    ...options,
    keys: keys.length ? keys : undefined,
  });
}

if (import.meta.main) await main(process.argv.slice(2));
