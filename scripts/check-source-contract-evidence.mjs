/** Offline-only Issue #12 evidence ledger; imports no provider/network client. */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function gitBlobSha(bytes) {
  return createHash('sha1')
    .update(`blob ${bytes.length}\0`)
    .update(bytes)
    .digest('hex');
}

function isCalendarDay(value) {
  if (
    typeof value !== 'string' ||
    !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value)
  )
    return false;
  const day = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

function evidenceSet(section, keys, label, count) {
  if (!Array.isArray(section?.verified) || !Array.isArray(section?.interrupted))
    throw new Error(`Missing evidence lists: ${label}`);
  const statuses = new Map();
  for (const [members, status] of [
    [section.verified, 'verified-at-checkpoint'],
    [section.interrupted, 'interrupted-unresolved'],
  ]) {
    for (const name of members) {
      if (!keys.has(name)) throw new Error(`Unknown registry source: ${name}`);
      if (statuses.has(name))
        throw new Error(`Duplicate or inconsistent ${label} evidence: ${name}`);
      statuses.set(name, status);
    }
  }
  if (section.verified.length !== count)
    throw new Error(`Checkpoint count mismatch: ${label}`);
  return statuses;
}

export function buildSourceEvidence(registryBytes, ledger) {
  if (!Buffer.isBuffer(registryBytes) || ledger?.version !== 1)
    throw new Error('Expected registry bytes and a version-1 evidence ledger.');
  const digest = gitBlobSha(registryBytes);
  if (digest !== ledger.registry?.gitBlobSha)
    throw new Error(
      'Registry changed; reconcile offline evidence against the new blob before reporting.',
    );
  const registry = JSON.parse(registryBytes);
  if (!registry || typeof registry !== 'object' || Array.isArray(registry))
    throw new Error('Expected a source registry object.');
  const names = new Set(Object.keys(registry));
  if (
    names.size !== ledger.registry.resourceCount ||
    !Number.isInteger(ledger.historical?.metadataAndSchemaCount) ||
    ledger.historical.metadataAndSchemaCount < 0 ||
    ledger.historical.metadataAndSchemaCount > names.size ||
    !Number.isInteger(ledger.historical?.exactKeyOperabilityCount) ||
    ledger.historical.exactKeyOperabilityCount < 0 ||
    ledger.historical.exactKeyOperabilityCount > names.size ||
    ledger.historical.packageAssociationWasExact !== false
  )
    throw new Error('Invalid registry or historical checkpoint.');
  if (!isCalendarDay(ledger.checkpoint?.asOf))
    throw new Error('Invalid checkpoint calendar date.');
  const memberships = evidenceSet(
    ledger.canonicalMembership,
    names,
    'package membership',
    ledger.checkpoint.canonicalMembershipCount,
  );
  const schemas = evidenceSet(
    ledger.minimalSchema,
    names,
    'minimal schema',
    ledger.checkpoint.minimalSchemaCount,
  );
  const ids = new Set();
  const bySource = Object.entries(registry).map(([name, entry]) => {
    if (
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(entry?.id ?? '') ||
      typeof entry?.url !== 'string' ||
      ids.has(entry.id)
    )
      throw new Error(`Missing, invalid or duplicate resource ID: ${name}`);
    const url = new URL(entry.url);
    if (
      url.origin !== 'https://data.gov.il' ||
      url.pathname.split('/').at(-1) !== entry.id ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error(
        `Official registry link does not match resource: ${name}`,
      );
    ids.add(entry.id);
    return {
      name,
      officialResourceId: entry.id,
      registryUrl: entry.url,
      canonicalMembership:
        memberships.get(name) ?? 'not-verified-at-checkpoint',
      minimalSchema: schemas.get(name) ?? 'not-verified-at-checkpoint',
    };
  });
  const countStates = (axis) =>
    Object.fromEntries(
      [
        'verified-at-checkpoint',
        'interrupted-unresolved',
        'not-verified-at-checkpoint',
      ].map((state) => [
        state,
        bySource.filter((entry) => entry[axis] === state).length,
      ]),
    );
  const bothCount = bySource.filter(
    (entry) =>
      entry.canonicalMembership === 'verified-at-checkpoint' &&
      entry.minimalSchema === 'verified-at-checkpoint',
  ).length;
  return {
    version: 1,
    registry: { gitBlobSha: digest, resourceCount: names.size },
    checkpoint: {
      asOf: ledger.checkpoint.asOf,
      evidence: ledger.checkpoint.evidence,
    },
    historical: ledger.historical,
    totals: {
      canonicalMembership: countStates('canonicalMembership'),
      minimalSchema: countStates('minimalSchema'),
      bothVerifiedAtCheckpoint: bothCount,
    },
    notProvenByThisReport: [
      'current-results-after-checkpoint',
      'row-key-uniqueness',
      'event-date-semantics',
      'population-and-year-coverage',
      'complete-physical-files',
      'redistribution-rights',
    ],
    bySource,
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv.length !== 2)
      throw new Error(
        'Run without arguments to check the pinned project registry.',
      );
    const registry = readFileSync(
      new URL('../src/data/resources.json', import.meta.url),
    );
    const ledger = JSON.parse(
      readFileSync(
        new URL(
          '../docs/research/source-contract-evidence.json',
          import.meta.url,
        ),
        'utf8',
      ),
    );
    process.stdout.write(
      JSON.stringify(buildSourceEvidence(registry, ledger), null, 2) + '\n',
    );
  } catch (error) {
    process.stderr.write(`Source evidence check failed: ${error.message}\n`);
    process.exitCode = 1;
  }
}
