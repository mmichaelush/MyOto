import { expect, test } from 'vitest';
import { personalImportStatistics } from '../../src/domain/personal-import-statistics';
import type { SpecialtySnapshot } from '../../src/domain/specialty-catalog';

function snapshot(
  total: number,
  rows: SpecialtySnapshot['rows'],
): SpecialtySnapshot {
  return { total, rows, updatedAt: '2026-12-01T07:00:00' };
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
  expect(
    result.map(({ id, observed, known, unknown }) => [
      id,
      observed,
      known,
      unknown,
    ]),
  ).toEqual([
    ['make', 69, 55, 14],
    ['year', 69, 49, 20],
    ['vehicle-class', 69, 55, 14],
  ]);
  expect(result[0].rows).toEqual([
    { kind: 'named', value: 'א', count: 35, shareOfSource: 35 / 69 },
    { kind: 'named', value: 'ב', count: 20, shareOfSource: 20 / 69 },
    {
      kind: 'unknown',
      value: 'לא צוין במקור',
      count: 14,
      shareOfSource: 14 / 69,
    },
  ]);
});

test('combines the sole small group with another group and does not label either', () => {
  const result = personalImportStatistics(
    snapshot(46, [
      ['גדול', 'דגם 1', 'פרטי', 2020, 30],
      ['נלווה', 'דגם 2', 'פרטי', 2020, 11],
      ['קטן', 'דגם 3', 'פרטי', 2020, 5],
    ]),
  )!;
  expect(result[0].grouped).toBe(2);
  expect(
    result[0].rows.map(({ kind, value, count }) => [kind, value, count]),
  ).toEqual([
    ['named', 'גדול', 30],
    ['pooled', 'סיווגים נוספים', 16],
  ]);
  expect(
    personalImportStatistics(snapshot(4, [['קטן', '', '', null, 4]]))?.[0].rows,
  ).toEqual([]);
});

test('fails closed if source counts do not reconcile or a count is invalid', () => {
  expect(
    personalImportStatistics(snapshot(6, [['א', '', '', null, 5]])),
  ).toBeNull();
  expect(
    personalImportStatistics(snapshot(4, [['א', '', '', null, 5]])),
  ).toBeNull();
  expect(
    personalImportStatistics(snapshot(4, [['א', '', '', null, 0]])),
  ).toBeNull();
  expect(
    personalImportStatistics(snapshot(0, []))?.every(
      (dimension) => dimension.rows.length === 0,
    ),
  ).toBe(true);
});
