import { expect, test } from 'vitest';
import type { Make, Variant } from '../../src/data/catalog';
import {
  coverageHeader,
  specificationCoverage,
} from '../../src/domain/catalog-specification-coverage';
import {
  catalogCoverage,
  coverageSource,
} from '../../src/data/specification-coverage';

const record = (variant: Partial<Variant>): Variant => ({
  id: 'P/1/2/2020',
  year: 2020,
  code: 2,
  type: 'P',
  name: 'Test',
  active: 1000,
  inactive: 200,
  variants: [],
  ...variant,
});
const snapshot = (records: Variant[]): Make[] => [
  {
    id: 'test',
    name: 'Test',
    models: [{ id: 't', name: 'Test', aliases: [], records }],
  },
];

test('counts tuples, preserving zero, missing values and unknown transmission', () => {
  const { total, groups } = specificationCoverage(
    snapshot([
      record({
        variants: [
          [null, null, null, 1, { safety: 0 }],
          [null, null, null, 0, { safety: 8 }],
          [null, null, null, null],
          [null, null, null, 2, { safety: 9 }],
          [null, null, null, null, { safety: 1.5 }],
        ],
      }),
      record({
        id: 'M/1/2/2020',
        type: 'M',
        variants: [[null, null, null, 0, { safety: 2 }]],
      }),
    ]),
  );
  expect(total).toEqual({
    tuples: 6,
    fuelKnown: 0,
    fuelUnknown: 6,
    propulsionKnown: 0,
    propulsionUnknown: 6,
    driveKnown: 0,
    driveUnknown: 6,
    safetyKnown: 3,
    safetyMissing: 3,
    safetyLevels: [1, 0, 1, 0, 0, 0, 0, 0, 1],
    automatic: 1,
    nonAutomatic: 2,
    transmissionMissing: 3,
  });
  expect(groups.map(({ type, year, tuples }) => [type, year, tuples])).toEqual([
    ['M', 2020, 1],
    ['P', 2020, 5],
  ]);
  expect(coverageHeader).not.toContain('plate');
});

test('rejects duplicate catalog keys and invalid year or type', () => {
  expect(() =>
    specificationCoverage(snapshot([record({}), record({})])),
  ).toThrow('Duplicate model-year key');
  for (const fields of [{ year: Number.NaN }, { type: 'unexpected row' }]) {
    expect(() => specificationCoverage(snapshot([record(fields)]))).toThrow(
      'Invalid production year or type',
    );
  }
});

test('current catalog totals reconcile without using active/inactive vehicle counts', () => {
  const { total, groups } = catalogCoverage;
  if (coverageSource.fetchedAt === '2026-11-25T07:46:03.471Z') {
    expect(coverageSource.updatedAt).toBe('2026-11-25T03:41:13.243618');
    expect(coverageSource.countsUpdatedAt).toBe('2026-11-25T03:35:12.077476');
    expect(total).toMatchObject({
      tuples: 102664,
      fuelKnown: 100251,
      fuelUnknown: 2413,
      propulsionKnown: 102664,
      propulsionUnknown: 0,
      driveKnown: 99824,
      driveUnknown: 2840,
      safetyKnown: 47991,
      safetyMissing: 54673,
      automatic: 89999,
      nonAutomatic: 12665,
      transmissionMissing: 0,
    });
  }
  expect(groups.reduce((sum, row) => sum + row.tuples, 0)).toBe(total.tuples);
  for (const row of [total, ...groups]) {
    expect(row.fuelKnown + row.fuelUnknown).toBe(row.tuples);
    expect(row.propulsionKnown + row.propulsionUnknown).toBe(row.tuples);
    expect(row.driveKnown + row.driveUnknown).toBe(row.tuples);
    expect(row.safetyKnown + row.safetyMissing).toBe(row.tuples);
    expect(row.safetyLevels.reduce((sum, value) => sum + value, 0)).toBe(
      row.safetyKnown,
    );
    expect(row.automatic + row.nonAutomatic + row.transmissionMissing).toBe(
      row.tuples,
    );
  }
});

test('treats blank, missing and explicit unknown source labels as unknown coverage', () => {
  const { total } = specificationCoverage(
    snapshot([
      record({
        variants: [
          [
            null,
            ' לא ידוע   קוד ',
            null,
            null,
            { propulsion: 'PLUG IN', drive: '4X2' },
          ],
          [
            null,
            'בנזין',
            null,
            null,
            { propulsion: 'לא ידוע קוד', drive: ' ' },
          ],
          [null, null, null, null],
        ],
      }),
    ]),
  );
  expect(total).toMatchObject({
    tuples: 3,
    fuelKnown: 1,
    fuelUnknown: 2,
    propulsionKnown: 1,
    propulsionUnknown: 2,
    driveKnown: 1,
    driveUnknown: 2,
  });
});
