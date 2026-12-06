import { expect, test } from 'vitest';
import {
  evOwnershipCsvRows,
  evOwnershipGroups,
} from '../../src/data/cbs-ev-ownership';

test('preserves published rounded ownership shares and distinct denominators', () => {
  expect(
    evOwnershipGroups.map(({ total, shares }) => [total, ...shares]),
  ).toEqual([
    [276404, 56, 29, 10.9, 4.2],
    [50904, 72.8, 14.2, 12.8, 0.2],
  ]);
  expect(evOwnershipGroups[0].shares.reduce((a, b) => a + b, 0)).toBeCloseTo(
    100.1,
  );
  const csv = evOwnershipCsvRows();
  expect(csv).toHaveLength(9);
  expect(csv[0]).toContain('published_ownership_count');
  for (const group of evOwnershipGroups) {
    expect(group.counts.reduce<number>((sum, count) => sum + count, 0)).toBe(
      group.total,
    );
    expect(
      group.counts.map((count) => +((count / group.total) * 100).toFixed(1)),
    ).toEqual(group.shares);
  }
  expect(csv.slice(1).map((row) => row[3])).toEqual([
    276404, 276404, 276404, 276404, 50904, 50904, 50904, 50904,
  ]);
  expect(csv.slice(1).map((row) => row[8])).toEqual([
    't20!B19',
    't20!B29',
    't20!B39',
    't20!B49',
    't20!B28',
    't20!B38',
    't20!B48',
    't20!B58',
  ]);
  expect(evOwnershipGroups[1].total).toBeLessThan(evOwnershipGroups[0].total);
  for (const [i, count] of evOwnershipGroups[1].counts.entries()) {
    expect(count).toBeLessThanOrEqual(evOwnershipGroups[0].counts[i]!);
  }
  expect(csv[1]).toContain('56.0');
  expect(csv[5]).toContain('72.8');
});
