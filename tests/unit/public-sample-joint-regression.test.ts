import { describe, expect, it } from 'vitest';
import {
  projectPublicSample,
  publicSampleJoint,
  sanitizeStoredJoint,
} from '../../src/domain/public-sample-buckets';

const sample = {
  n: 20,
  colors: [['neutral', 20] as const],
  fuel: [['known', 20] as const],
  ownership: [
    ['group-a', 11],
    ['group-b', 9],
  ] as const,
  trims: [
    ['trim-a', 11],
    ['trim-b', 9],
  ] as const,
  observedAt: '2020-01-02T00:00:00.000Z',
  observationMetadata: { method: 'synthetic' },
};
const cohort = {
  ...sample,
  ownership: [...sample.ownership],
  trims: [...sample.trims],
};
type Joint = NonNullable<
  Parameters<typeof sanitizeStoredJoint>[0]['ownershipByTrim']
>;

describe('cohort joint-output fail-closed behavior', () => {
  it('clears a stale carry-forward joint table already missing a count of four', () => {
    const entries: Joint = [
      ['trim-a', 'group-a', 6],
      ['trim-a', 'group-b', 5],
      ['trim-b', 'group-a', 5],
    ];
    const originalEntries = structuredClone(entries);
    const previous = Object.freeze({ ...cohort, ownershipByTrim: entries });
    const sanitized = sanitizeStoredJoint(previous);
    expect(sanitized).not.toBe(previous);
    expect(sanitized.ownershipByTrim).toEqual([]);
    expect(previous.ownershipByTrim).toEqual(originalEntries);
    expect(previous.ownershipByTrim).toHaveLength(3);
    expect(sanitized.observedAt).toBe(previous.observedAt);
    expect(sanitized.observationMetadata).toBe(previous.observationMetadata);
    expect(sanitized.ownership).toBe(previous.ownership);
    expect(sanitized.trims).toBe(previous.trims);
  });

  it('does not introduce joint data into a carried-forward cohort without any', () => {
    expect(sanitizeStoredJoint(cohort)).toBe(cohort);
    expect(Object.hasOwn(cohort, 'ownershipByTrim')).toBe(false);
    expect(projectPublicSample(cohort).ownershipByTrim).toBeUndefined();
  });

  it('preserves an already safe stored record by reference', () => {
    const valid = {
      ...cohort,
      ownershipByTrim: [
        ['trim-a', 'group-a', 11],
        ['trim-b', 'group-b', 9],
      ] satisfies Joint,
    };
    expect(sanitizeStoredJoint(valid)).toBe(valid);
  });

  it.each([19, Infinity, NaN])('rejects invalid totals (%s)', (total) => {
    expect(
      publicSampleJoint(
        [['trim-a', 'group-a', 19]],
        [['trim-a', 19]],
        [['group-a', 19]],
        total,
      ),
    ).toEqual([]);
  });

  it.each([
    { label: 'null array', bad: null },
    { label: 'object instead of array', bad: {} },
    { label: 'null member', bad: [null] },
    {
      label: 'extra member in otherwise reconciled tuple',
      bad: [
        ['trim-a', 'group-a', 11, 0],
        ['trim-b', 'group-b', 9],
      ],
    },
  ])('clears malformed joint input ($label) without exposing it', ({ bad }) => {
    // Model unvalidated JSON, while leaving unrelated input fields valid.
    const previous = { ...cohort, ownershipByTrim: bad as unknown as Joint };
    expect(sanitizeStoredJoint(previous).ownershipByTrim).toEqual([]);
    expect(projectPublicSample(previous).ownershipByTrim).toEqual([]);
    expect(sanitizeStoredJoint(previous).observationMetadata).toBe(
      previous.observationMetadata,
    );
  });
});
