import { describe, expect, test } from 'vitest';
import {
  annualFleetAgeAndTransferViews,
  annualFleetFlowViews,
  annualStockViews,
  annualTrendViews,
} from '../../src/domain/cbs-annual-fleet';

describe('CBS year-end fleet stock', () => {
  test('agrees with the published independent national totals and disjoint vehicle types', () => {
    const [national, ...types] = annualStockViews();
    expect(national.denominator).toBe(4348275);
    expect(national.rows.map(({ count }) => count)).toEqual([
      2977631, 547149, 587314, 19916, 216265,
    ]);
    expect(types.reduce((sum, row) => sum + row.denominator, 0)).toBe(
      national.denominator,
    );
    expect(
      types
        .filter(({ id }) => id.includes('truck'))
        .reduce((sum, row) => sum + row.denominator, 0),
    ).toBe(307900);
    for (const view of [national, ...types]) {
      expect(view.shown).toBe(view.denominator);
      expect(view.remainder).toBe(0);
      expect(
        view.rows.reduce((sum, row) => sum + (row.share ?? 0), 0),
      ).toBeCloseTo(1, 12);
    }
  });

  test('retains CBS dashes, without manufacturing a count or share', () => {
    const view = annualStockViews().find(({ id }) => id === 'bus')!;
    expect(view.denominator).toBe(25962);
    expect(view.rows[0]).toMatchObject({ count: null, share: null });
    expect(view.rows[4]).toMatchObject({ count: 2842, share: 2842 / 25962 });
  });

  test('rejects mismatched types instead of inventing a national denominator', () => {
    expect(() =>
      annualStockViews([
        ['all', 'כל הסוגים', 10, 3, 0, 7, null, null],
        ['private', 'פרטי', 9, 3, 0, 6, null, null],
      ]),
    ).toThrow(/reconcile/);
  });

  test('trend uses each year’s full source denominator, preserving the 2025 type limitation', () => {
    const trend = annualTrendViews();
    const national = annualStockViews()[0];
    expect(trend.map(({ denominator }) => denominator)).toEqual([
      3840104, 3973311, 4101377, 4220410, 4348275,
    ]);
    const latest = trend.at(-1)!;
    expect(latest.denominator).toBe(national.denominator);
    expect(latest.rows.map(({ count }) => count)).toEqual([
      216265, 487457, 99857,
    ]);
    expect(latest.rows[1].count! + latest.rows[2].count!).toBe(
      national.rows[2].count,
    );
    expect(latest.shown + latest.remainder).toBe(latest.denominator);
    expect(latest.rows[2].share).toBe(99857 / 4348275);
  });
});

describe('CBS active national fleet movements', () => {
  test('reconciles annual balances with independently published stock totals', () => {
    const flow = annualFleetFlowViews();
    const stocks = new Map(
      annualTrendViews().map(({ year, denominator }) => [
        Number(year),
        denominator,
      ]),
    );
    expect(
      flow.map(({ year, added, removed, net }) => [year, added, removed, net]),
    ).toEqual([
      [2023, 383655, 255589, 128066],
      [2024, 396531, 277498, 119033],
      [2025, 419447, 291582, 127865],
    ]);
    for (const { year, opening, net, closing, growth } of flow) {
      expect(opening).toBe(stocks.get(year - 1));
      expect(closing).toBe(stocks.get(year));
      expect(growth).toBe(net / opening);
    }
  });

  test('rejects inconsistent yearly balances, source discontinuities and invalid counts', () => {
    const [row, next] = annualFleetFlowViews();
    expect(() => annualFleetFlowViews([{ ...row, removed: -1 }])).toThrow(
      /reconcile/,
    );
    expect(() => annualFleetFlowViews([{ ...row, net: row.net + 1 }])).toThrow(
      /reconcile/,
    );
    expect(() =>
      annualFleetFlowViews([{ ...row, closing: row.closing + 1 }]),
    ).toThrow(/reconcile/);
    expect(() =>
      annualFleetFlowViews([row, { ...next, year: next.year + 1 }]),
    ).toThrow(/reconcile/);
    expect(() =>
      annualFleetFlowViews([
        row,
        { ...next, opening: next.opening + 1, closing: next.closing + 1 },
      ]),
    ).toThrow(/reconcile/);
    expect(
      annualFleetFlowViews([
        { ...row, opening: 100, added: 9, removed: 10, net: -1, closing: 99 },
      ])[0].growth,
    ).toBe(-0.01);
  });
});

describe('CBS stock age and vehicles changing ownership', () => {
  test('retains published age and matching year-end populations', () => {
    const [all, ...types] = annualFleetAgeAndTransferViews();
    expect(all).toMatchObject({
      age2024: 7.7,
      age2025: 7.8,
      stock2024: 4220410,
      stock2025: 4348275,
    });
    for (const key of ['stock2024', 'stock2025'] as const) {
      expect(types.reduce((sum, row) => sum + row[key], 0)).toBe(all[key]);
    }
    expect(types.find(({ id }) => id === 'light-truck')).toMatchObject({
      age2024: 11.6,
      age2025: 11.6,
    });
  });

  test('uses distinct vehicles and each matching 2025 stock denominator', () => {
    const [all, ...types] = annualFleetAgeAndTransferViews();
    expect(all.transferred).toBe(702156);
    expect(all.transferShare * 100).toBeCloseTo(16.147920727184918, 10);
    expect(types.reduce((sum, { transferred }) => sum + transferred, 0)).toBe(
      all.transferred,
    );
    expect(types.find(({ id }) => id === 'private')).toMatchObject({
      transferred: 604033,
      stock2025: 3789429,
    });
  });
});
