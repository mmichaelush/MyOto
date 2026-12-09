import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const normalize = (value) =>
  typeof value === 'string'
    ? value.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase()
    : '';
const validCode = /^[A-Z0-9][A-Z0-9 ./_-]{1,39}$/;
const pair = (left, right) => JSON.stringify([left, right]);

export function auditModelEngineLinks(catalog, engine) {
  const positions = new Map();
  const catalogRows = [];
  const modelYears = new Set();
  const segment = /^[a-z0-9][a-z0-9-]*$/;
  const makeIds = new Set();
  for (const make of catalog.makes) {
    if (
      typeof make.id !== 'string' ||
      !segment.test(make.id) ||
      makeIds.has(make.id)
    )
      throw new Error('Invalid or duplicate make route key');
    makeIds.add(make.id);
    const modelIds = new Set();
    for (const model of make.models) {
      if (
        typeof model.id !== 'string' ||
        !segment.test(model.id) ||
        modelIds.has(model.id)
      )
        throw new Error('Invalid or duplicate model route key');
      modelIds.add(model.id);
      for (const row of model.records) {
        if (
          typeof row.id !== 'string' ||
          row.id === '' ||
          row.id.trim() !== row.id ||
          !Number.isInteger(row.year) ||
          row.year <= 0
        )
          throw new Error('Invalid catalog variant key or model year');
        const path = [make.id, model.id, row.year].join('/');
        modelYears.add(path);
        catalogRows.push(row);
        if (!positions.has(row.id)) positions.set(row.id, []);
        positions.get(row.id).push(path);
      }
    }
  }

  const codeSet = new Set();
  const codeVariantPairs = new Set();
  const distinctVariants = new Set();
  const missingVariants = new Set();
  const ambiguousVariants = new Set();
  const sourceLinks = new Set();
  const linkedPaths = new Set();
  let invalidCodes = 0;
  let duplicateCodes = 0;
  let invalidEntries = 0;
  let duplicateEntries = 0;
  let totalEntries = 0;
  let totalObservations = 0;
  let resolvedEntries = 0;
  let missingEntries = 0;
  let ambiguousEntries = 0;
  let missingObservations = 0;
  let ambiguousObservations = 0;
  for (const [raw, variants] of engine.entries) {
    const code = normalize(raw);
    // Do not repair or guess at source values that are not already canonical.
    if (raw !== code || !validCode.test(code)) {
      invalidCodes++;
      continue;
    }
    if (codeSet.has(code)) duplicateCodes++;
    codeSet.add(code);

    for (const [id, count] of variants) {
      if (
        typeof id !== 'string' ||
        id.length === 0 ||
        !Number.isSafeInteger(count) ||
        count <= 0
      ) {
        invalidEntries++;
        continue;
      }
      const key = pair(code, id);
      if (codeVariantPairs.has(key)) duplicateEntries++;
      codeVariantPairs.add(key);
      totalEntries++;
      totalObservations += count;
      distinctVariants.add(id);
      const candidates = positions.get(id);
      if (!candidates) {
        missingEntries++;
        missingObservations += count;
        missingVariants.add(id);
      } else if (candidates.length !== 1) {
        ambiguousEntries++;
        ambiguousObservations += count;
        ambiguousVariants.add(id);
      } else {
        resolvedEntries++;
        sourceLinks.add(pair(candidates[0], code));
        linkedPaths.add(candidates[0]);
      }
    }
  }

  return {
    catalog: {
      updatedAt: catalog.updatedAt ?? null,
      variantRecords: catalogRows.length,
      distinctVariantIds: positions.size,
      ambiguousVariantIds: [...positions.values()].filter(
        (paths) => paths.length > 1,
      ).length,
      modelYearPaths: modelYears.size,
      linkedModelYearPaths: linkedPaths.size,
      unlinkedModelYearPaths: modelYears.size - linkedPaths.size,
    },
    engine: {
      updatedAt: engine.updatedAt ?? null,
      sampled: engine.sampled ?? null,
      skipped: engine.skipped ?? null,
      distinctCanonicalCodes: codeSet.size,
      invalidCodes,
      duplicateCodes,
      invalidEntries,
      duplicateEntries,
      positiveCodeVariantEntriesIncludingDuplicates: totalEntries,
      distinctCodeVariantKeys: codeVariantPairs.size,
      resolvedEntries,
      missingEntries,
      ambiguousEntries,
      distinctObservedVariantIds: distinctVariants.size,
      distinctMissingVariantIds: missingVariants.size,
      distinctAmbiguousVariantIds: ambiguousVariants.size,
      observationDenominatorIncludingDuplicates: totalObservations,
      missingObservations,
      ambiguousObservations,
    },
    sourceJoin: { distinctModelYearCodePairs: sourceLinks.size },
  };
}

export function compareApplicationRouteLinks(forward, inverse) {
  const agreement = [...forward].filter((key) => inverse.has(key)).length;
  return {
    forwardPairs: forward.size,
    inversePairs: inverse.size,
    agreement,
    forwardOnly: forward.size - agreement,
    inverseOnly: inverse.size - agreement,
  };
}

const invoked =
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  // Full hexadecimal SHA only, then read only the two committed public aggregates.
  const revision = process.argv[2];
  if (process.argv.length !== 3 || !/^[0-9a-f]{40}$/.test(revision ?? '')) {
    console.error(
      'Usage: node scripts/audit-model-engine-links.mjs FULL_COMMIT_SHA',
    );
    process.exitCode = 2;
  } else {
    const read = (path) =>
      JSON.parse(
        execFileSync('git', ['show', revision + ':' + path], {
          encoding: 'utf8',
          maxBuffer: 48 * 1024 * 1024,
        }),
      );
    console.log(
      JSON.stringify(
        {
          revision,
          ...auditModelEngineLinks(
            read('src/data/catalog.json'),
            read('src/data/engine-catalog.json'),
          ),
        },
        null,
        2,
      ),
    );
  }
}
