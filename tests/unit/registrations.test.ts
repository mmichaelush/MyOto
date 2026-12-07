import { expect, test } from 'vitest';
import {
  registrationModelIndex,
  registrationComparison,
  registrationCoverage,
  registrationMatchedMonths,
  registrationTotal,
  type RegistrationMonth,
} from '../../src/domain/registrations';

test('compares only matching months with counts from both sources', () => {
  const rows: RegistrationMonth[] = [
    [202501, 10, 5],
    [202502, 100, 0],
    [202601, 20, 10],
    [202602, 1000, null],
    [202603, 40, 0],
  ];
  expect(registrationTotal(rows[3])).toBeNull();
  expect(registrationMatchedMonths(rows, 2026)).toEqual([
    {
      month: 202601,
      previousMonth: 202501,
      current: 30,
      previous: 15,
      change: 1,
    },
  ]);
  expect(registrationComparison(rows, 2026)).toEqual({
    months: 1,
    currentTotal: 30,
    previousTotal: 15,
    change: 1,
  });
});

test('links keys across years only when all catalog rows identify the same model', () => {
  const index = registrationModelIndex([
    {
      id: 'make',
      models: [
        {
          id: 'first',
          records: [
            { id: 'P/1/10/2024' },
            { id: 'P/1/10/2025' },
            { id: 'P/1/20/2025' },
          ],
        },
        { id: 'second', records: [{ id: 'P/1/20/2024' }] },
      ],
    },
  ]);
  expect(index.get('P/1/10')).toBe('make/first');
  expect(index.get('P/1/20')).toBeNull();
  expect(index.get('M/1/10')).toBeUndefined();
});

test('retains observed zero totals in matched months without dividing by zero', () => {
  expect(
    registrationMatchedMonths(
      [
        [202501, 0, 0],
        [202601, 2, 0],
      ],
      2026,
    ),
  ).toEqual([
    {
      month: 202601,
      previousMonth: 202501,
      current: 2,
      previous: 0,
      change: null,
    },
  ]);
});

test('calendar coverage counts observed zeros and excludes missing and duplicate months', () => {
  const rows: RegistrationMonth[] = [
    [202501, 0, 0],
    [202502, 10, 11],
    [202503, 6, 0],
    [202503, 6, 0],
    [202503, 6, 0],
    [202601, 0, 0],
    [202602, 12, 1],
    [202602, 12, 1],
    [202603, 5, 0],
    [202604, 8, null],
    [202613, 9, 9],
  ];
  expect(registrationCoverage(rows, 2026)).toEqual({
    months: 2,
    missing: [2, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    total: 5,
  });
  expect(registrationComparison(rows, 2026)).toEqual({
    months: 1,
    currentTotal: 0,
    previousTotal: 0,
    change: null,
  });
});
