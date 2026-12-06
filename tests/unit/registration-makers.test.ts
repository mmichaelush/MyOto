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
