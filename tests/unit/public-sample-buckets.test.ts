import { describe, expect, it } from 'vitest';
import {
  projectMileageCoverage,
  projectPublicSample,
  publicSampleBuckets,
  publicSampleOther,
  publicSamplePooled,
} from '../../src/domain/public-sample-buckets';

describe('public-registry sample display buckets', () => {
  for (const remainder of [1, 2, 3, 4]) {
    it(`combines a residual of ${remainder} with the smallest named bucket`, () => {
      const out = publicSampleBuckets(
        [
          ['large', 15 - remainder],
          ['smallest', 5],
          ['rare', remainder],
        ],
        20,
      );
      expect(out).toEqual([
        ['large', 15 - remainder],
        [publicSamplePooled, 5 + remainder],
      ]);
      expect(publicSampleBuckets(out, 20)).toEqual(out);
    });
  }
  it('breaks ties deterministically and preserves the empty, safe remainder, and known-only cases', () => {
    const tied = [
      ['common', 9],
      ['a', 5],
      ['b', 5],
      ['rare', 1],
    ] as const;
    expect(publicSampleBuckets(tied, 20)).toEqual([
      ['common', 9],
      ['a', 5],
      [publicSamplePooled, 6],
    ]);
    expect(publicSampleBuckets([...tied].reverse(), 20)).toEqual(
      publicSampleBuckets(tied, 20),
    );
    expect(publicSampleBuckets([['all', 20]], 20)).toEqual([['all', 20]]);
    expect(
      publicSampleBuckets(
        [
          ['all', 15],
          ['tiny', 3],
          ['smaller', 2],
        ],
        20,
      ),
    ).toEqual([
      ['all', 15],
      [publicSampleOther, 5],
    ]);
    expect(publicSampleBuckets([['all', 19]], 19)).toEqual([]);
    expect(publicSampleBuckets([], 0)).toEqual([]);
    expect(publicSampleBuckets([['all', 19]], 20)).toEqual([]);
    expect(publicSampleBuckets([['all', 21]], 20)).toEqual([]);
  });
  it('projects legacy residuals, withholds the unsafe joint table, and preserves mileage', () => {
    const source = {
      n: 20,
      mileage: { n: 6 },
      ownership: [
        ['common', 11],
        ['removed', 5],
        [publicSampleOther, 4],
      ] as [string, number][],
      colors: [['common', 20]] as [string, number][],
      fuel: [['common', 20]] as [string, number][],
      trims: [['any', 20]] as [string, number][],
      ownershipByTrim: [
        ['any', 'common', 11],
        ['any', 'removed', 5],
      ] as [string, string, number][],
    };
    const projected = projectPublicSample(source);
    expect(projected.ownership).toEqual([
      ['common', 11],
      [publicSamplePooled, 9],
    ]);
    expect(projected.ownershipByTrim).toEqual([]);
    expect(projected.mileage).toBe(source.mileage);
    expect(source.ownership[2]).toEqual([publicSampleOther, 4]);
    expect(projectPublicSample(projected)).toEqual(projected);
  });
});

describe('public mileage coverage', () => {
  const sampleSize = 30;
  const quartiles = { p25: 30_000, median: 40_000, p75: 50_000 };

  it.each([1, 2, 3, 4])(
    'withholds exact coverage and summable bands when the complement is %i',
    (missing) => {
      const n = sampleSize - missing;
      const mileage = {
        ...quartiles,
        n,
        bands: [
          [40_000, 10],
          [60_000, n - 10],
        ] as const,
      };
      const sample = {
        n: sampleSize,
        colors: [],
        ownership: [],
        fuel: [],
        trims: [],
        mileage,
      };
      const projected = projectPublicSample(sample);
      expect(JSON.parse(JSON.stringify(projected.mileage))).toEqual({
        ...quartiles,
        n: null,
      });
      expect(projectMileageCoverage(mileage, sampleSize)).toEqual(
        projected.mileage,
      );
      expect(projectPublicSample(projected)).toEqual(projected);
      expect(sample.mileage.n).toBe(n);
      expect(sample.mileage.bands).toHaveLength(2);
    },
  );

  it.each([0, 5])('preserves safe coverage with complement %i', (missing) => {
    const mileage = { ...quartiles, n: sampleSize - missing };
    expect(projectMileageCoverage(mileage, sampleSize)).toBe(mileage);
  });
});
