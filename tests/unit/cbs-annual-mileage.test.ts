import { describe, expect, it } from 'vitest';
import {
  annualMileageByType,
  annualMileageSource,
  annualMileageYears,
} from '../../src/data/cbs-annual-mileage';

describe('calendar-year CBS mileage aggregates', () => {
  it('contains eight category rows from the same 2023–2025 edition', () => {
    expect(annualMileageYears).toEqual([2023, 2024, 2025]);
    expect(annualMileageByType).toHaveLength(8);
    expect(new Set(annualMileageByType.map(({ type }) => type)).size).toBe(8);
    expect(annualMileageSource.tables).toMatch(/27_26_330b\.pdf#page=5$/);
    expect(annualMileageSource.methodology).toMatch(/27_26_330b\.pdf#page=1$/);
  });

  it('keeps rounded means separate from totals and published change', () => {
    expect(annualMileageByType[0]).toMatchObject({
      averageThousandKm: [16, 15.9, 15.9, -0.6],
      totalMillionKm: [65945, 67538, 69314, 2.6],
    });
    expect(annualMileageByType[1]).toMatchObject({
      averageThousandKm: [14.7, 14.7, 14.7, -0.6],
      totalMillionKm: [52572, 54216, 55776, 2.9],
    });
    expect(annualMileageByType[5]).toMatchObject({
      averageThousandKm: [45.1, 42, 42.5, 1],
      totalMillionKm: [700, 648, 643, -0.7],
    });
  });
});
