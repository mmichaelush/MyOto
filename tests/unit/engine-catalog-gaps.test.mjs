import assert from 'node:assert/strict';
import { test } from 'vitest';
import { auditEngineCatalogGaps } from '../../scripts/audit-engine-catalog-gaps.mjs';

const key = (code, year, type = 'P') => [type, 12, code, year].join('/');
const record = (code, year, active = 0, inactive = 0, type = 'P') => ({
  id: key(code, year, type),
  code,
  year,
  active,
  inactive,
  type,
});
const catalog = (...models) => ({
  catalogSchema: 3,
  updatedAt: '2026-11-25T03:35:12',
  generation: { modelCounts: '2026-11-25T03:35:12' },
  makes: [{ id: 'synthetic-maker', models }],
});
const model = (id, ...records) => ({ id, records });
const engine = (...entries) => ({
  schema: 1,
  source: '053cea08-09bc-40ec-8f7a-156f0677aff3',
  updatedAt: '2026-11-24T03:37:31',
  entries,
});

test('separates reported stock and linked sibling years without inventing joins', () => {
  const result = auditEngineCatalogGaps(
    catalog(
      model('a', record(5, 2020), record(5, 2021, 3)),
      model('b', record(6, 2021, 0, 3)),
      model('c', record(7, 2021)),
    ),
    engine([
      'DEMO',
      [
        [key(5, 2020), 2],
        [key(5, 2022), 1],
      ],
    ]),
  );
  assert.equal(result.denominators.linkedModelYearPaths, 1);
  assert.equal(result.denominators.unlinkedModelYearPaths, 3);
  assert.equal(result.unlinkedByReportedStock.hasActiveCount.paths, 1);
  assert.equal(
    result.unlinkedByReportedStock.hasActiveCount.modelHasLinkInAnotherYear,
    1,
  );
  assert.equal(result.unlinkedByReportedStock.inactiveCountOnly.paths, 1);
  assert.equal(result.unlinkedByReportedStock.noPositiveCount.paths, 1);
  assert.deepEqual(result.missingByCatalogEvidence.onlyEarlierFamilyYears, {
    variants: 1,
    entries: 1,
    observations: 1,
  });
});

test('classifies exact absence separately from alternatives and copies no keys', () => {
  const first = [
    model('a', record(5, 2019), record(5, 2021), record(5, 2020, 1, 0, 'M')),
    model('b', record(6, 2021)),
  ];
  const second = [
    [
      'DEMO',
      [
        [key(5, 2020), 11],
        [key(6, 2020), 8],
      ],
    ],
    [
      'ALT',
      [
        [key(5, 2020), 2],
        [key(77, 2020), 5],
        ['not-a-tuple', 6],
      ],
    ],
  ];
  const report = auditEngineCatalogGaps(catalog(...first), engine(...second));
  assert.deepEqual(
    auditEngineCatalogGaps(
      catalog(...first.toReversed()),
      engine(...second.toReversed()),
    ),
    report,
  );
  assert.deepEqual(report.missingTotal, {
    variants: 4,
    entries: 5,
    observations: 32,
  });
  assert.deepEqual(report.missingByCatalogEvidence.familyYearsOnBothSides, {
    variants: 1,
    entries: 2,
    observations: 13,
  });
  assert.equal(
    report.missingByCatalogEvidence.onlyLaterFamilyYears.variants,
    1,
  );
  assert.equal(
    report.missingByCatalogEvidence.noSameTypeMakerAndModelFamily.variants,
    1,
  );
  assert.equal(report.missingByCatalogEvidence.unqualifiedTuple.variants, 1);
  assert.deepEqual(report.otherTypeSameCodesAndYear, {
    variants: 1,
    entries: 2,
    observations: 13,
  });
  const json = JSON.stringify(report);
  for (const id of [key(5, 2020), key(77, 2020), 'not-a-tuple', 'DEMO'])
    assert.equal(json.includes(id), false);
});

test('prior snapshot presence does not link a currently absent key; duplicate paths stay ambiguous', () => {
  const current = catalog(
    model('a', record(6, 2020)),
    model('b', record(6, 2020)),
  );
  const scan = engine([
    'DEMO',
    [
      [key(5, 2020), 7],
      [key(6, 2020), 3],
    ],
  ]);
  const historical = [
    {
      revision: 'b'.repeat(40),
      catalog: catalog(model('older', record(5, 2020))),
    },
    {
      revision: 'a'.repeat(40),
      catalog: catalog(model('older', record(5, 2020))),
    },
  ];
  const result = auditEngineCatalogGaps(current, scan, historical);
  assert.equal(result.denominators.linkedModelYearPaths, 0);
  assert.equal(
    result.unlinkedByReportedStock.noPositiveCount.pathsWithAmbiguousEngineKey,
    2,
  );
  assert.equal(
    result.historicalExactPresence[0].revision,
    historical[1].revision,
  );
  assert.deepEqual(result.uniqueHistoricalPresence, {
    variants: 1,
    entries: 1,
    observations: 7,
  });
  assert.deepEqual(result.missingTotal, {
    variants: 1,
    entries: 1,
    observations: 7,
  });
});

test('refuses incompatible sources, invalid tuple evidence, and duplicate reference SHAs', () => {
  const matching = catalog(model('a', record(5, 2020)));
  const scan = engine(['DEMO', [[key(5, 2020), 7]]]);
  assert.throws(
    () => auditEngineCatalogGaps(matching, { ...scan, source: 'unrelated' }),
    /Unsupported engine catalog source/,
  );
  assert.throws(
    () =>
      auditEngineCatalogGaps(
        catalog(model('a', { ...record(5, 2020), active: null })),
        scan,
      ),
    /Invalid catalog tuple evidence/,
  );
  const ref = { revision: 'a'.repeat(40), catalog: matching };
  assert.throws(
    () => auditEngineCatalogGaps(matching, scan, [ref, ref]),
    /different full/,
  );
});

test('legacy reference keys qualify only as historical presence, not current stock', () => {
  const current = catalog(model('current', record(6, 2020)));
  const legacy = {
    ...catalog(model('older', { ...record(5, 2020), active: null })),
    catalogSchema: undefined,
  };
  const scan = engine(['DEMO', [[key(5, 2020), 5]]]);
  const result = auditEngineCatalogGaps(current, scan, [
    { revision: 'a'.repeat(40), catalog: legacy },
  ]);
  assert.equal(result.historicalExactPresence[0].catalogSchema, null);
  assert.equal(result.historicalExactPresence[0].catalogVariantRecords, 1);
  assert.equal(result.uniqueHistoricalPresence.variants, 1);
  assert.equal(result.denominators.linkedModelYearPaths, 0);
  assert.equal(result.unlinkedByReportedStock.noPositiveCount.paths, 1);
  assert.throws(
    () => auditEngineCatalogGaps(legacy, scan),
    /Unsupported catalog schema/,
  );
});
