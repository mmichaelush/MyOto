import { expect, test } from 'vitest';
import {
  compareOwnershipShares,
  countryComposition,
  ownershipComposition,
  ownershipShareComparison,
  validateComposition,
} from '../../src/domain/cbs-fleet-composition';

test('keeps published country shares and annual denominators without rebasing', () => {
  expect(
    countryComposition.map(({ year, denominator, sumTenths }) => [
      year,
      denominator,
      sumTenths,
    ]),
  ).toEqual([
    [2025, 4348275, 999],
    [2024, 4220410, 1001],
    [2023, 4101377, 1000],
    [2022, 3973311, 1000],
    [2021, 3840104, 1000],
  ]);
  expect(
    countryComposition[0].rows.find(({ category }) => category === 'סין')
      ?.tenths,
  ).toBe(62);
  expect(
    countryComposition.at(-1)!.rows.find(({ category }) => category === 'סין')
      ?.tenths,
  ).toBe(8);
  expect(countryComposition[0].rows.at(-1)).toEqual({
    category: 'אחר ולא ידוע',
    tenths: 200,
  });
});

test('separates private year-end ownership and first-road populations', () => {
  expect(
    ownershipComposition.map(({ group, denominator, rows, sumTenths }) => [
      group,
      denominator,
      rows[0].tenths,
      sumTenths,
    ]),
  ).toEqual([
    ['year-end-private', 3789429, 887, 1001],
    ['new-private-first-road', 276404, 560, 1001],
  ]);
  expect(
    ownershipComposition
      .flatMap(({ rows }) => rows)
      .every((row) => !Object.hasOwn(row, 'count')),
  ).toBe(true);
});
test('rejects duplicated categories, invalid precision and totals beyond rounding tolerance', () => {
  const model = ownershipComposition[0];
  expect(() =>
    validateComposition({ ...model, rows: [model.rows[0], model.rows[0]] }),
  ).toThrow(/Repeated/);
  expect(() =>
    validateComposition({ ...model, rows: [{ category: 'א', tenths: 0.1 }] }),
  ).toThrow(/precision/);
  expect(() =>
    validateComposition({ ...model, rows: [{ category: 'א', tenths: 900 }] }),
  ).toThrow(/reconcile/);
});

test('compares published shares in percentage points without estimating counts', () => {
  expect(ownershipShareComparison.map((row) => row.gapTenths)).toEqual([
    -327, 223, 73, 31,
  ]);
  const [stock, firstRoad] = ownershipComposition;
  expect(
    compareOwnershipShares(stock, {
      ...firstRoad,
      rows: [...firstRoad.rows].reverse(),
    }),
  ).toEqual(ownershipShareComparison);
});

test('does not compare mismatched periods, populations or categories', () => {
  const [stock, firstRoad] = ownershipComposition;
  expect(compareOwnershipShares(firstRoad, stock)).toEqual([]);
  expect(compareOwnershipShares(stock, { ...firstRoad, year: 2024 })).toEqual(
    [],
  );
  expect(
    compareOwnershipShares(stock, {
      ...firstRoad,
      rows: [...firstRoad.rows.slice(0, 3), { category: 'אחר', tenths: 42 }],
    }),
  ).toEqual([]);
});
