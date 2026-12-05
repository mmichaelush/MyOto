import { expect, test } from 'vitest';
import type { FleetCell } from '../../src/domain/fleet';
import { fleetDemographics } from '../../src/domain/fleet-demographics';

const cell = (
  make: string,
  year: number,
  active: number,
  inactive = 0,
): FleetCell => [make, year, 'P', active, inactive];

test('computes age quantiles weighted by active vehicles and exposes year coverage', () => {
  const result = fleetDemographics(
    [
      cell('alpha', 2026, 50, 400),
      cell('alpha', 2016, 50),
      cell('beta', 2027, 20),
    ],
    2026,
  );
  expect(result.age).toMatchObject({
    eligible: 120,
    known: 100,
    unknown: 20,
    fraction: 100 / 120,
    status: 'available',
    mean: 5,
    median: 5,
    deciles: [0, 0, 0, 0, 5, 10, 10, 10, 10],
  });
});

test('uses the whole eligible snapshot as share denominator and suppresses sparse makes', () => {
  const result = fleetDemographics(
    [
      cell('beta', 2020, 6),
      cell('beta', 2024, 4),
      cell('', 2024, 6),
      cell('alpha', 0, 110),
      cell('small', 2024, 9, 1000),
    ],
    2026,
  );
  expect(result.makes).toEqual({
    eligible: 135,
    known: 129,
    unknown: 6,
    fraction: 129 / 135,
    minimum: 10,
    shareMinimum: 100,
    suppressedGroups: 1,
    rows: [
      { make: 'alpha', active: 110, share: 110 / 135 },
      { make: 'beta', active: 10, share: 10 / 135 },
    ],
  });
  expect(result.age.status).toBe('sparse');
  expect(result.age).not.toHaveProperty('median');
});

test('distinguishes empty active stock, unknown age and the age threshold', () => {
  expect(fleetDemographics([cell('alpha', 2020, 0, 500)], 2026)).toMatchObject({
    age: {
      eligible: 0,
      known: 0,
      unknown: 0,
      fraction: undefined,
      status: 'unavailable',
    },
    makes: { eligible: 0, known: 0, rows: [] },
  });
  expect(fleetDemographics([cell('alpha', 1899, 120)], 2026).age).toMatchObject(
    {
      eligible: 120,
      known: 0,
      unknown: 120,
      fraction: 0,
      status: 'unavailable',
    },
  );
  expect(
    fleetDemographics([cell('alpha', 2020, 99)], 2026).makes.rows[0]?.share,
  ).toBeUndefined();
  expect(fleetDemographics([cell('alpha', 2020, 99)], 2026).age.status).toBe(
    'sparse',
  );
  expect(fleetDemographics([cell('alpha', 2020, 100)], 2026).age.status).toBe(
    'available',
  );
});

test('rejects unsafe active counts and an invalid reference year', () => {
  expect(() => fleetDemographics([cell('alpha', 2020, -1)], 2026)).toThrow(
    'active fleet count',
  );
  expect(() => fleetDemographics([], Number.NaN)).toThrow('snapshot year');
  expect(() =>
    fleetDemographics(
      [cell('alpha', 2020, Number.MAX_SAFE_INTEGER), cell('beta', 2020, 1)],
      2026,
    ),
  ).toThrow('Active fleet total');
});

test('keeps make counts and suppresses rates for a small denominator', () => {
  const result = fleetDemographics([cell('alpha', 2020, 99)], 2026);
  expect(result.makes.rows).toEqual([
    { make: 'alpha', active: 99, share: undefined },
  ]);
});
