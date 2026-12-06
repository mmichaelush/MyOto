import { expect, test } from 'vitest';
import {
  personalImportMinimum,
  personalImportStatistics,
} from '../../src/domain/personal-import-statistics';
import type { SpecialtySnapshot } from '../../src/domain/specialty-catalog';

function snapshot(
  total: number,
  rows: SpecialtySnapshot['rows'],
  updatedAt = '2026-12-01T07:00:00',
): SpecialtySnapshot {
  return { total, rows, updatedAt };
}

test('keeps the total source-record denominator separate from dimension coverage', () => {
  const result = personalImportStatistics(
    snapshot(69, [
      ['א', 'דגם 1', 'פרטי', 2020, 20],
      ['א', 'דגם 2', 'פרטי', 2021, 15],
      ['ב', 'דגם 3', 'מסחרי', null, 20],
      ['', 'דגם 4', '', 2021, 14],
    ]),
  )!;
  expect(result.observed).toBe(69);
  expect(result.dimensions.map(({ id, coverage }) => [id, coverage])).toEqual([
    ['make', { known: 55, unknown: 14 }],
    ['year', { known: 49, unknown: 20 }],
    ['vehicle-class', { known: 55, unknown: 14 }],
  ]);
  expect(result.dimensions[0].rows).toEqual([
    { kind: 'named', value: 'א', count: 35, shareOfSource: 35 / 69 },
    { kind: 'named', value: 'ב', count: 20, shareOfSource: 20 / 69 },
    {
      kind: 'unknown',
      value: 'לא ידוע או לא תקין',
      count: 14,
      shareOfSource: 14 / 69,
    },
  ]);
});

test('pools the sole small group with an additional cell without naming either', () => {
  const result = personalImportStatistics(
    snapshot(46, [
      ['גדול', 'דגם 1', 'פרטי', 2020, 30],
      ['נלווה', 'דגם 2', 'פרטי', 2020, 11],
      ['קטן', 'דגם 3', 'פרטי', 2020, 5],
    ]),
  )!;
  expect(
    result.dimensions[0].rows.map(({ kind, value, count }) => [
      kind,
      value,
      count,
    ]),
  ).toEqual([
    ['named', 'גדול', 30],
    ['pooled', 'סיווגים מקובצים', 16],
  ]);
});

test('hides both the denominator and coverage when the whole source is sparse', () => {
  const result = personalImportStatistics(
    snapshot(6, [
      ['קטן', '', '', 2010, 4],
      ['', '', '', null, 2],
    ]),
  )!;
  expect(result.observed).toBeNull();
  expect(
    result.dimensions.every(
      ({ coverage, rows }) => coverage === null && !rows.length,
    ),
  ).toBe(true);
});

test('covers historical years and treats years after the source revision as unknown', () => {
  const result = personalImportStatistics(
    snapshot(47, [
      ['א', '', 'פרטי', 1886, 15],
      ['א', '', 'פרטי', 2026, 15],
      ['א', '', 'פרטי', 2027, 10],
      ['א', '', 'פרטי', 2099, 7],
    ]),
  )!;
  const year = result.dimensions[1];
  expect(year.coverage).toEqual({ known: 30, unknown: 17 });
  expect(
    year.rows.filter(({ kind }) => kind === 'named').map(({ value }) => value),
  ).toEqual(['1886', '2026']);
  expect(year.rows.find(({ kind }) => kind === 'unknown')?.count).toBe(17);
});

test('suppresses both coverage counters whenever unknown belongs to a pool', () => {
  const result = personalImportStatistics(
    snapshot(54, [
      ['א', '', 'פרטי', 2018, 34],
      ['ב', '', 'פרטי', 2019, 16],
      ['', '', 'פרטי', 2099, 4],
    ]),
  )!;
  for (const dimension of result.dimensions.slice(0, 2)) {
    expect(dimension.coverage).toBeNull();
    expect(dimension.rows.map(({ kind, count }) => [kind, count])).toEqual([
      ['named', 34],
      ['pooled', 20],
    ]);
  }
  // Complementary case: an otherwise large unknown count entered the pool.
  const complement = personalImportStatistics(
    snapshot(16, [
      ['א', '', 'פרטי', 2019, 4],
      ['', '', 'פרטי', null, 12],
    ]),
  )!.dimensions[0];
  expect(complement.coverage).toBeNull();
  expect(complement.rows.map(({ kind, count }) => [kind, count])).toEqual([
    ['pooled', 16],
  ]);
});

test('reconciles every public partition and excludes all sub-threshold counts', () => {
  for (const large of [0, 10, 20])
    for (const medium of [0, 3, 8, 12])
      for (const unknown of [0, 3, 8, 12]) {
        const rows = [
          ['א', '', 'פרטי', 2020, large],
          ['ב', '', 'מסחרי', 2021, medium],
          ['', '', '', null, unknown],
        ] as SpecialtySnapshot['rows'];
        const result = personalImportStatistics(
          snapshot(
            large + medium + unknown,
            rows.filter((row) => row[4]),
          ),
        )!;
        for (const dim of result.dimensions) {
          expect(dim.rows.reduce((sum, { count }) => sum + count, 0)).toBe(
            result.observed ?? 0,
          );
          expect(
            dim.rows.every(({ count }) => count >= personalImportMinimum),
          ).toBe(true);
          if (dim.coverage) {
            expect(dim.coverage.known + dim.coverage.unknown).toBe(
              result.observed,
            );
            expect(
              dim.coverage.unknown === 0 ||
                dim.coverage.unknown >= personalImportMinimum,
            ).toBe(true);
          }
        }
      }
});

test('fails closed if counts do not reconcile, a count is invalid, or the source date is invalid', () => {
  expect(
    personalImportStatistics(snapshot(6, [['א', '', '', null, 5]])),
  ).toBeNull();
  expect(
    personalImportStatistics(snapshot(4, [['א', '', '', null, 5]])),
  ).toBeNull();
  expect(
    personalImportStatistics(snapshot(4, [['א', '', '', null, 0]])),
  ).toBeNull();
  expect(personalImportStatistics(snapshot(0, [], '2026-02-31'))).toBeNull();
  expect(
    personalImportStatistics(snapshot(0, [], '2026-11-25Tinvalid')),
  ).toBeNull();
  expect(
    personalImportStatistics(snapshot(0, []))?.dimensions.every(
      (dimension) => dimension.rows.length === 0,
    ),
  ).toBe(true);
});
