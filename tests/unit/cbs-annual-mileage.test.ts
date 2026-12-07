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

it('matches all 64 cells from CBS bulletin 330/2026 page 5', () => {
  // Independent transcription in the PDF extraction order (change, 2025, 2024, 2023).
  // Tables B (thousands of km per vehicle) and C (millions of km), respectively.
  const b = [
    [-0.6, 15.9, 15.9, 16],
    [-0.6, 14.7, 14.7, 14.7],
    [1.2, 27.1, 26.8, 26.9],
    [0.4, 62.4, 62.2, 63.6],
    [0.7, 52.4, 52, 54],
    [1, 42.5, 42, 45.1],
    [-3, 16.9, 17.4, 17.7],
    [-1.2, 7.7, 7.8, 7.5],
  ];
  const c = [
    [2.6, 69314, 67538, 65945],
    [2.9, 55776, 54216, 52572],
    [1.9, 8513, 8358, 8420],
    [0.8, 1519, 1507, 1555],
    [1.4, 1353, 1335, 1318],
    [-0.7, 643, 648, 700],
    [3, 134, 130, 124],
    [2.2, 1375, 1345, 1254],
  ];
  expect(
    annualMileageByType.map(({ averageThousandKm }) =>
      [...averageThousandKm].reverse(),
    ),
  ).toEqual(b);
  expect(
    annualMileageByType.map(({ totalMillionKm }) =>
      [...totalMillionKm].reverse(),
    ),
  ).toEqual(c);
});
