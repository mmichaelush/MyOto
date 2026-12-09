import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { auditModelEngineLinks } from './audit-model-engine-links.mjs';

const primaryEngineSource = '053cea08-09bc-40ec-8f7a-156f0677aff3';
const commitId = /^[0-9a-f]{40}$/;
const isCommitId = (value) =>
  typeof value === 'string' && value.length === 40 && commitId.test(value);
const routeKey = /^[a-z0-9][a-z0-9-]*$/;
const engineCode = /^[A-Z0-9][A-Z0-9 ./_-]{1,39}$/;

function revisionStamp(raw) {
  if (raw == null) return null;
  if (typeof raw !== 'string')
    throw new Error('Invalid source revision timestamp');
  const value =
    /^((?:19|20)[0-9]{2}-[0-9]{2}-[0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]{1,6})?Z?$/.exec(
      raw,
    );
  const day = value && new Date(value[1] + 'T00:00:00Z');
  if (
    !value ||
    value[0] !== raw ||
    !day ||
    !Number.isFinite(day.getTime()) ||
    day.toISOString().slice(0, 10) !== value[1] ||
    Number(value[2]) > 23 ||
    Number(value[3]) > 59 ||
    Number(value[4]) > 59
  )
    throw new Error('Invalid source revision timestamp');
  return raw;
}

const gitRead = (args) =>
  execFileSync('git', args, {
    encoding: 'utf8',
    maxBuffer: 48 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'ignore'],
  });

export function assertCatalogHistory(current, historical, git = gitRead) {
  if (
    !isCommitId(current) ||
    historical.length > 3 ||
    !historical.every((ref) => isCommitId(ref) && ref !== current) ||
    new Set(historical).size !== historical.length
  )
    throw new Error(
      'Use one current commit and different full catalog reference SHAs',
    );
  for (const sha of [current, ...historical]) {
    if (git(['cat-file', '-t', sha]).trim() !== 'commit')
      throw new Error('Catalog references must be commit objects');
  }
  for (const previous of historical) {
    try {
      git(['merge-base', '--is-ancestor', previous, current]);
    } catch {
      throw new Error('Historical catalog reference must be a strict ancestor');
    }
  }
}

function isTuple(id) {
  if (typeof id !== 'string' || id.trim() !== id) return false;
  const [type, maker, code, year, ...rest] = id.split('/');
  return (
    rest.length === 0 &&
    /^[PM]$/.test(type) &&
    /^[1-9][0-9]{0,7}$/.test(maker) &&
    /^[1-9][0-9]{0,7}$/.test(code) &&
    /^(?:19|20)[0-9]{2}$/.test(year)
  );
}

function catalogIndex(catalog, historical = false) {
  const schema = catalog.catalogSchema;
  // Legacy snapshots qualify key presence only; never their stock totals.
  if (schema !== 3 && !(historical && (schema === 2 || schema === undefined)))
    throw new Error('Unsupported catalog schema');
  const positions = new Map();
  const paths = new Map();
  const familyYears = new Map();
  const otherTypes = new Map();
  for (const make of catalog.makes) {
    for (const model of make.models) {
      if (
        typeof make.id !== 'string' ||
        typeof model.id !== 'string' ||
        !routeKey.test(make.id) ||
        !routeKey.test(model.id)
      )
        throw new Error('Invalid catalog route');
      for (const row of model.records) {
        if (!isTuple(row.id)) throw new Error('Invalid catalog tuple');
        const [type, maker, code, year] = row.id.split('/');
        if (
          type !== row.type ||
          Number(code) !== row.code ||
          Number(year) !== row.year ||
          (!historical &&
            (!Number.isSafeInteger(row.active) ||
              row.active < 0 ||
              !Number.isSafeInteger(row.inactive) ||
              row.inactive < 0))
        )
          throw new Error('Invalid catalog tuple evidence');

        const modelPath = [make.id, model.id].join('/');
        const path = [modelPath, year].join('/');
        const current = paths.get(path) ?? {
          modelPath,
          records: 0,
          hasActive: false,
          hasInactive: false,
          keys: new Set(),
        };
        current.records++;
        current.hasActive ||= !historical && row.active > 0;
        current.hasInactive ||= !historical && row.inactive > 0;
        current.keys.add(row.id);
        paths.set(path, current);
        if (!positions.has(row.id)) positions.set(row.id, []);
        positions.get(row.id).push(path);

        const family = [type, maker, code].join('/');
        if (!familyYears.has(family)) familyYears.set(family, new Set());
        familyYears.get(family).add(Number(year));
        const codedYear = [maker, code, year].join('/');
        if (!otherTypes.has(codedYear)) otherTypes.set(codedYear, new Set());
        otherTypes.get(codedYear).add(type);
      }
    }
  }
  return { positions, paths, familyYears, otherTypes };
}

function absenceCategory(index, id) {
  if (!isTuple(id))
    return { category: 'unqualifiedTuple', otherTypeSameCodesAndYear: false };
  const [type, maker, code, rawYear] = id.split('/');
  const year = Number(rawYear);
  const years = [
    ...(index.familyYears.get([type, maker, code].join('/')) ?? []),
  ];
  const earlier = years.some((other) => other < year);
  const later = years.some((other) => other > year);
  const otherTypeSameCodesAndYear = [
    ...(index.otherTypes.get([maker, code, rawYear].join('/')) ?? []),
  ].some((other) => other !== type);
  return {
    category:
      earlier && later
        ? 'familyYearsOnBothSides'
        : earlier
          ? 'onlyEarlierFamilyYears'
          : later
            ? 'onlyLaterFamilyYears'
            : 'noSameTypeMakerAndModelFamily',
    otherTypeSameCodesAndYear,
  };
}

const emptyGap = () => ({
  paths: 0,
  catalogVariantRecords: 0,
  modelHasLinkInAnotherYear: 0,
  pathsWithAmbiguousEngineKey: 0,
});
const emptyAbsence = () => ({ variants: 0, entries: 0, observations: 0 });
const increment = (target, evidence) => {
  target.variants++;
  target.entries += evidence.entries;
  target.observations += evidence.observations;
};

export function auditEngineCatalogGaps(catalog, engine, references = []) {
  if (engine.schema !== 1 || engine.source !== primaryEngineSource)
    throw new Error('Unsupported engine catalog source or schema');
  if (
    references.length > 3 ||
    !references.every(({ revision }) => isCommitId(revision)) ||
    new Set(references.map(({ revision }) => revision)).size !==
      references.length
  )
    throw new Error('Use at most three different full catalog reference SHAs');

  // Existing published exact-join tool is the denominator check, not a resolver.
  const baseline = auditModelEngineLinks(catalog, engine);
  const index = catalogIndex(catalog);
  const linkedPaths = new Set();
  const linkedModels = new Set();
  const ambiguousKeys = new Set();
  const absent = new Map();
  for (const [raw, variants] of engine.entries) {
    if (
      typeof raw !== 'string' ||
      !engineCode.test(raw) ||
      raw !== raw.normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase()
    )
      continue;
    for (const [id, count] of variants) {
      if (
        typeof id !== 'string' ||
        !id ||
        !Number.isSafeInteger(count) ||
        count <= 0
      )
        continue;
      const paths = index.positions.get(id);
      if (paths?.length === 1) {
        linkedPaths.add(paths[0]);
        linkedModels.add(index.paths.get(paths[0]).modelPath);
      } else if (paths) {
        ambiguousKeys.add(id);
      } else {
        const amounts = absent.get(id) ?? { entries: 0, observations: 0 };
        amounts.entries++;
        amounts.observations += count;
        absent.set(id, amounts);
      }
    }
  }

  const unlinkedByReportedStock = {
    hasActiveCount: emptyGap(),
    inactiveCountOnly: emptyGap(),
    noPositiveCount: emptyGap(),
  };
  for (const [path, record] of index.paths) {
    if (linkedPaths.has(path)) continue;
    const group =
      unlinkedByReportedStock[
        record.hasActive
          ? 'hasActiveCount'
          : record.hasInactive
            ? 'inactiveCountOnly'
            : 'noPositiveCount'
      ];
    group.paths++;
    group.catalogVariantRecords += record.records;
    if (linkedModels.has(record.modelPath)) group.modelHasLinkInAnotherYear++;
    if ([...record.keys].some((key) => ambiguousKeys.has(key)))
      group.pathsWithAmbiguousEngineKey++;
  }

  const missingByCatalogEvidence = {
    familyYearsOnBothSides: emptyAbsence(),
    onlyEarlierFamilyYears: emptyAbsence(),
    onlyLaterFamilyYears: emptyAbsence(),
    noSameTypeMakerAndModelFamily: emptyAbsence(),
    unqualifiedTuple: emptyAbsence(),
  };
  const otherTypeSameCodesAndYear = emptyAbsence();
  const missingTotal = emptyAbsence();
  for (const [id, counts] of absent) {
    const classification = absenceCategory(index, id);
    increment(missingByCatalogEvidence[classification.category], counts);
    if (classification.otherTypeSameCodesAndYear)
      increment(otherTypeSameCodesAndYear, counts);
    increment(missingTotal, counts);
  }
  if (
    linkedPaths.size !== baseline.catalog.linkedModelYearPaths ||
    index.paths.size !== baseline.catalog.modelYearPaths ||
    missingTotal.entries !== baseline.engine.missingEntries ||
    missingTotal.variants !== baseline.engine.distinctMissingVariantIds ||
    missingTotal.observations !== baseline.engine.missingObservations ||
    ambiguousKeys.size !== baseline.engine.distinctAmbiguousVariantIds
  )
    throw new Error('Gap buckets do not reconcile with the exact-join audit');

  const referencedUnion = new Set();
  const historicalExactPresence = [...references]
    .sort(({ revision: a }, { revision: b }) => a.localeCompare(b))
    .map(({ revision, catalog: earlierCatalog }) => {
      const earlier = catalogIndex(earlierCatalog, true);
      const exactKeys = emptyAbsence();
      const ambiguousKeys = emptyAbsence();
      for (const [id, counts] of absent) {
        const paths = earlier.positions.get(id);
        if (!paths) continue;
        if (paths.length === 1) {
          referencedUnion.add(id);
          increment(exactKeys, counts);
        } else {
          increment(ambiguousKeys, counts);
        }
      }
      return {
        revision,
        updatedAt: revisionStamp(earlierCatalog.updatedAt),
        catalogSchema: earlierCatalog.catalogSchema ?? null,
        catalogVariantRecords: [...earlier.paths.values()].reduce(
          (sum, row) => sum + row.records,
          0,
        ),
        exactKeys,
        ambiguousKeys,
      };
    });
  const uniqueHistoricalPresence = emptyAbsence();
  for (const id of referencedUnion)
    increment(uniqueHistoricalPresence, absent.get(id));

  return {
    policy: 'exact-current-join-only',
    provenance: {
      catalogUpdatedAt: revisionStamp(baseline.catalog.updatedAt),
      modelCountsUpdatedAt: revisionStamp(catalog.generation?.modelCounts),
      modelDetailsUpdatedAt: revisionStamp(catalog.generation?.modelDetails),
      engineUpdatedAt: revisionStamp(baseline.engine.updatedAt),
      engineSource: engine.source,
    },
    denominators: {
      modelYearPaths: baseline.catalog.modelYearPaths,
      catalogVariantRecords: baseline.catalog.variantRecords,
      linkedModelYearPaths: baseline.catalog.linkedModelYearPaths,
      unlinkedModelYearPaths: baseline.catalog.unlinkedModelYearPaths,
      engineCodeVariantEntriesIncludingDuplicates:
        baseline.engine.positiveCodeVariantEntriesIncludingDuplicates,
      engineObservationDenominatorIncludingDuplicates:
        baseline.engine.observationDenominatorIncludingDuplicates,
    },
    unlinkedByReportedStock,
    missingTotal,
    missingByCatalogEvidence,
    // This indicator may overlap the missing-by-evidence categories.
    otherTypeSameCodesAndYear,
    historicalExactPresence,
    uniqueHistoricalPresence,
  };
}

const invoked =
  process.argv[1] &&
  realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (invoked) {
  const [revision, ...historical] = process.argv.slice(2);
  if (
    !isCommitId(revision) ||
    historical.length > 3 ||
    new Set(historical).size !== historical.length ||
    !historical.every((value) => isCommitId(value) && value !== revision)
  ) {
    console.error(
      'Usage: node scripts/audit-engine-catalog-gaps.mjs FULL_COMMIT_SHA [UP_TO_THREE_OLDER_CATALOG_SHAS]',
    );
    process.exitCode = 2;
  } else {
    const read = (commit, path) =>
      JSON.parse(gitRead(['show', commit + ':' + path]));
    try {
      assertCatalogHistory(revision, historical);
      const result = auditEngineCatalogGaps(
        read(revision, 'src/data/catalog.json'),
        read(revision, 'src/data/engine-catalog.json'),
        historical.map((revision) => ({
          revision,
          catalog: read(revision, 'src/data/catalog.json'),
        })),
      );
      console.log(JSON.stringify({ revision, ...result }, null, 2));
    } catch {
      console.error(
        'Unable to audit the exact committed public catalog inputs.',
      );
      process.exitCode = 1;
    }
  }
}
