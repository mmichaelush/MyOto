import { expect, test } from 'vitest';
import {
  chassisEvidence,
  compareQualifiedChassis,
  engineMatch,
  engineSerial,
} from '../../src/data/sources';

test('equal normalized characters cannot verify two different identity kinds', () => {
  // The comparator consumes classified evidence, not provider strings.
  const left = { kind: 'vin', value: 'synthetic-comparator-a' } as const;
  const right = {
    kind: 'historical',
    value: 'synthetic-comparator-a',
  } as const;
  expect(compareQualifiedChassis(left, right)).toBe('conflicting');
  expect(compareQualifiedChassis(right, left)).toBe('conflicting');
  expect(compareQualifiedChassis(left, left)).toBe('verified');
  expect(compareQualifiedChassis(right, right)).toBe('verified');
  expect(
    compareQualifiedChassis(left, {
      ...right,
      value: 'synthetic-comparator-b',
    }),
  ).toBe('different');
});

test('the explicit test-only historical label needs its documented native field', () => {
  const native = { misgeret: 'synthetic-qa-historical-a' };
  const alias = { shilda: 'synthetic-qa-historical-a' };
  expect(chassisEvidence(native, 'private_cars_1').kind).toBe('historical');
  expect(chassisEvidence(alias, 'private_cars_1').kind).toBe('unclassified');
  expect(chassisEvidence(alias, 'personalImport').kind).toBe('historical');
  expect(
    chassisEvidence(
      { ...native, shilda: 'synthetic-qa-historical-b' },
      'private_cars_1',
    ).kind,
  ).toBe('conflicting');
});

test('engine evidence rejects trailing punctuation and requires an exact normalized match', () => {
  const first = { mispar_manoa: 'synthetic-engine-1' };
  const same = { mispar_manoa: 'SYNTHETIC-ENGINE-1' };
  const different = { mispar_manoa: 'synthetic-engine-2' };
  const malformed = { mispar_manoa: 'synthetic-engine-1---' };
  expect(engineSerial(first)).toBe('SYNTHETIC-ENGINE-1');
  expect(engineMatch(first, same)).toBe(true);
  expect(engineMatch(first, different)).toBe(false);
  expect(engineSerial(malformed)).toBeUndefined();
  expect(engineMatch(malformed, malformed)).toBe(false);
});
