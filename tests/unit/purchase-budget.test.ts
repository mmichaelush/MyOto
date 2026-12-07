import { describe, expect, it } from 'vitest';
import {
  purchaseAmount,
  purchaseBudget,
} from '../../src/domain/purchase-budget';

describe('purchase budget', () => {
  it('parses decimal inputs exactly to integer agorot', () => {
    expect(purchaseAmount('0.01')).toBe(1);
    expect(purchaseAmount('.5')).toBe(50);
    expect(purchaseAmount('.05')).toBe(5);
    expect(purchaseAmount('70.1')).toBe(7010);
    expect(purchaseAmount('10000000')).toBe(1000000000);
    for (const invalid of [
      '',
      '.',
      '-2',
      '-.2',
      '1e2',
      '.5e1',
      '.001',
      '1.001',
      '10000000.01',
    ])
      expect(purchaseAmount(invalid)).toBeNull();
  });

  it('distinguishes no asking price, a free car, and upfront costs over budget', () => {
    expect(purchaseBudget(100, [101])).toEqual({
      extra: 101,
      forCar: 0,
      extraShortfall: 1,
      includingAsking: null,
      balance: null,
    });
    expect(purchaseBudget(100, [50, 49], 0).balance).toBe(1);
  });

  it('compares asking price plus costs to the whole budget', () => {
    expect(purchaseBudget(1000, [110, 10], 881).balance).toBe(-1);
    expect(purchaseBudget(1000, [110, 10], 880).balance).toBe(0);
  });
});
