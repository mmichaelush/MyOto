import { describe, expect, it } from 'vitest';
import { registrationMakerRanking } from '../../src/domain/registration-makers';

const makeByModel = new Map([
  ['test-a/one', { id: 'test-a', name: 'Fixture A' }],
  ['test-a/two', { id: 'test-a', name: 'Fixture A' }],
  ['test-b/one', { id: 'test-b', name: 'Fixture B' }],
]);

describe('manufacturer registration ranking', () => {
  it('uses the closed matched-month intersection and all coded registrations as denominator', () => {
    const result = registrationMakerRanking(
      [
        [202401, 100, 20],
        [202402, 110, null],
        [202501, 120, 22],
        [202502, 400, 90],
        [202503, 600, 99],
      ],
      {
        'test-a/one': [
          [202401, 10],
          [202501, 22],
          [202502, 120],
          [202503, 150],
        ],
        'test-a/two': [
          [202401, 5],
          [202501, 8],
        ],
        'test-b/one': [
          [202401, 4],
          [202501, 10],
        ],
        'unmapped/model': [[202501, 70]],
      },
      makeByModel,
      2025,
      '2025-03-04T12:00:00Z',
    )!;
    expect(result.current).toMatchObject({
      months: [202501],
      coded: 120,
      matched: 40,
    });
    expect(result.previous).toMatchObject({
      months: [202401],
      coded: 100,
      matched: 19,
    });
    expect(result.rows).toMatchObject([
      {
        make: 'test-a',
        currentCount: 30,
        priorCount: 15,
        shareOfCoded: 0.25,
        change: 1,
      },
      { make: 'test-b', currentCount: 10, priorCount: null, change: null },
    ]);
  });

  it('leaves prior period unavailable when it has no retained closed months', () => {
    const result = registrationMakerRanking(
      [
        [202501, 90, 10],
        [202502, 80, 20],
      ],
      {
        'test-a/one': [
          [202501, 20],
          [202502, 25],
        ],
      },
      makeByModel,
      2025,
      '2025-02-24T12:00:00Z',
    )!;
    expect(result.previous).toBeNull();
    expect(result.current.months).toEqual([202501]);
  });

  it('fails closed when matched registration counts exceed the coded denominator', () => {
    expect(
      registrationMakerRanking(
        [[202501, 25, 10]],
        { 'test-a/one': [[202501, 26]] },
        makeByModel,
        2025,
        '2025-02-24T12:00:00Z',
      ),
    ).toBeNull();
  });
});

describe('registration ranking input and comparison integrity', () => {
  const months: Parameters<typeof registrationMakerRanking>[0] = [
    [202501, 100, 20],
    [202502, 100, 20],
  ];
  const run = (
    totals: Parameters<typeof registrationMakerRanking>[0] = months,
    series: Parameters<typeof registrationMakerRanking>[1] = {
      'test-a/one': [[202501, 10]],
    },
  ) =>
    registrationMakerRanking(
      totals,
      series,
      makeByModel,
      2025,
      '2025-03-04T12:00:00Z',
    );

  it('rejects duplicate model/month rows, whether identical or conflicting', () => {
    expect(
      run(months, {
        'test-a/one': [
          [202501, 10],
          [202501, 10],
        ],
      }),
    ).toBeNull();
    expect(
      run(months, {
        'test-a/one': [
          [202501, 10],
          [202501, 11],
        ],
      }),
    ).toBeNull();
  });

  it('rejects duplicate source totals instead of overwriting a conflicting denominator', () => {
    expect(
      run([
        [202501, 100, 20],
        [202501, 200, 20],
      ]),
    ).toBeNull();
    expect(
      run([
        [202501, 100, 20],
        [202501, 100, 20],
      ]),
    ).toBeNull();
  });

  it('does not allow negative counts to mask overcoverage', () => {
    expect(
      run(months, {
        'test-a/one': [[202501, 120]],
        'test-b/one': [[202501, -25]],
      }),
    ).toBeNull();
    expect(run([[202501, 100, -1]])).toBeNull();
    expect(run([[202501, -10, 20]])).toBeNull();
  });

  it('rejects fractional or unsafe counts and overflowing period totals', () => {
    const max = Number.MAX_SAFE_INTEGER;
    expect(run(months, { 'test-a/one': [[202501, 10.5]] })).toBeNull();
    expect(run(months, { 'test-a/one': [[202501, max + 1]] })).toBeNull();
    expect(run([[202501, 100.5, 20]])).toBeNull();
    expect(run([[202501, max + 1, 0]])).toBeNull();
    expect(run([[202501, max, 1]])).toBeNull();
    expect(
      run([
        [202501, max, 0],
        [202502, 20, 0],
      ]),
    ).toBeNull();
  });

  it('rejects invalid calendar months, unknown series months, and overcoverage from unjoined rows', () => {
    expect(run([[202500, 80, 20], ...months])).toBeNull();
    expect(
      run(months, {
        'test-a/one': [
          [202501, 10],
          [202513, 10],
        ],
      }),
    ).toBeNull();
    expect(
      run(months, {
        'test-a/one': [
          [202501, 10],
          [202503, 10],
        ],
      }),
    ).toBeNull();
    expect(
      run(months, {
        'test-a/one': [[202501, 10]],
        'unmapped:model': [[202501, 95]],
      }),
    ).toBeNull();
  });

  it('does not treat validated closed months without any matched models as a comparison period', () => {
    const result = run([[202401, 100, 20], [202402, 100, 20], ...months], {
      'test-a/one': [
        [202401, 0],
        [202501, 10],
        [202502, 15],
      ],
    })!;
    expect(result.current.months).toEqual([202501, 202502]);
    expect(result.current.coded).toBe(200);
    expect(result.current.matched).toBe(25);
    expect(result.previous).toBeNull();
    expect(result.rows[0]).toMatchObject({ priorCount: null, change: null });
  });

  it('pairs only same calendar months with mapping coverage on both sides', () => {
    const result = run([[202401, 100, 20], [202402, 100, 20], ...months], {
      'test-a/one': [
        [202402, 9],
        [202501, 10],
        [202502, 18],
      ],
    })!;
    expect(result.current.months).toEqual([202502]);
    expect(result.previous?.months).toEqual([202402]);
    expect(result.rows[0]).toMatchObject({
      currentCount: 18,
      priorCount: 9,
      change: 1,
    });
  });
});
