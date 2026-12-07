import { describe, expect, it } from 'vitest';
import {
  classifyTaxiLabComparison,
  type TaxiLabComparison,
} from '../../src/domain/history-evidence';

const model = { year: 2012, maker: 'fictional-make', name: 'fictional-model' };
const pair: TaxiLabComparison = {
  label: 'Fictional pair',
  taxi: {
    plateLabel: 'fictional-plate-a',
    category: 'taxi',
    day: '2026-07-22',
    basis: 'cancellation_record',
    source: 'fictional cancellation',
    identity: 'fictional-a',
    model,
  },
  privateVehicle: {
    plateLabel: 'fictional-plate-b',
    category: 'private',
    day: '2026-10-08',
    basis: 'registry_snapshot',
    source: 'fictional snapshot',
    identity: 'fictional-a',
    model,
  },
};

describe('synthetic former-taxi comparison', () => {
  it('qualifies an ordered pair only as a candidate', () => {
    expect(classifyTaxiLabComparison(pair)).toBe('candidate');
  });

  it.each([null, 'unusable'] as const)(
    'does not infer missing or unusable identity (%s)',
    (identity) => {
      expect(
        classifyTaxiLabComparison({
          ...pair,
          taxi: { ...pair.taxi, identity },
        }),
      ).toBe('unresolved');
    },
  );

  it.each([
    { identity: 'fictional-b' },
    { model: { ...model, name: 'other-fictional-model' } },
    { day: '2026-07-21' },
    { day: '2026-07-22' },
    { plateLabel: 'fictional-plate-a' },
  ] as const)(
    'flags a known contradiction without rewriting evidence (%j)',
    (change) => {
      const conflicting = {
        ...pair,
        privateVehicle: { ...pair.privateVehicle, ...change },
      };
      const before = JSON.stringify(conflicting);
      expect(classifyTaxiLabComparison(conflicting)).toBe('conflict');
      expect(JSON.stringify(conflicting)).toBe(before);
    },
  );

  it.each([
    { day: '2026-09-31' },
    { basis: 'cancellation_record' },
    { model: null },
  ] as const)(
    'keeps unsupported date or model evidence unresolved (%j)',
    (change) => {
      expect(
        classifyTaxiLabComparison({
          ...pair,
          privateVehicle: { ...pair.privateVehicle, ...change },
        }),
      ).toBe('unresolved');
    },
  );
});
