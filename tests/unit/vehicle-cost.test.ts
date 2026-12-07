import { describe, expect, it } from 'vitest';
import { ownershipCost, vehicleCost } from '../../src/domain/vehicle-cost';

describe('ownership cost per kilometer', () => {
  it('includes depreciation over the complete period, unlike running cost per km', () => {
    const annual = vehicleCost({
      distance: 10_000,
      consumption: 18,
      unitPrice: 1,
      insurance: 0,
      maintenance: 0,
      licensing: 0,
    })!;
    expect(annual.perKilometer).toBe(0.18);
    const period = ownershipCost(annual.yearly, 3, 120_000, 80_000, 10_000)!;
    expect(period.total).toBe(45_400);
    expect(period.perKilometer).toBeCloseTo(1.51333333, 7);
  });

  it('keeps the total without a finite positive distance or finite quotient', () => {
    for (const distance of [
      0,
      -1,
      NaN,
      Infinity,
      Number.MAX_VALUE,
      Number.MIN_VALUE,
    ]) {
      expect(ownershipCost(1800, 3, 120_000, 80_000, distance)).toEqual({
        operating: 5400,
        depreciation: 40_000,
        total: 45_400,
        perKilometer: undefined,
      });
    }
  });

  it('retains a negative net cost if resale exceeds the combined costs', () => {
    expect(ownershipCost(1000, 2, 10_000, 16_000, 1000)).toEqual({
      operating: 2000,
      depreciation: -6000,
      total: -4000,
      perKilometer: -2,
    });
  });
});
