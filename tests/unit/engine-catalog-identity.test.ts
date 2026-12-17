import { expect, it, vi } from 'vitest';
import {
  engineCodesForKeys,
  engineModels,
  engineObservationsForKeys,
  engines,
} from '../../src/data/engine-catalog';

vi.mock('../../src/data/catalog', () => {
  const variant = (id: string, cc: number) => ({
    id,
    year: 2021,
    variants: [[null, null, cc]],
  });
  return {
    catalog: {
      makes: [
        {
          id: 'maker',
          name: 'Maker',
          models: [
            {
              id: 'a',
              name: 'A',
              records: [
                variant('dupe', 1100),
                variant('unique', 1500),
                variant('shared', 1800),
              ],
            },
            { id: 'b', name: 'B', records: [variant('dupe', 1400)] },
            { id: 'c', name: 'C', records: [variant('dupe', 2200)] },
          ],
        },
      ],
    },
  };
});

vi.mock('../../src/data/engine-catalog.json?raw', () => ({
  default: JSON.stringify({
    entries: [
      [
        'AAA',
        [
          ['dupe', 7],
          ['unique', 3],
          ['shared', 5],
          ['missing', 2],
        ],
      ],
      ['BBB', [['shared', 9]]],
    ],
    retired: [['LEGACY', [['1978', 'Old', 'Old', 'Old', 12]]]],
  }),
}));

it('quarantines every duplicate variant ID without reducing observations', () => {
  const engine = engines.find(({ code }) => code === 'AAA');
  if (!engine) throw new Error('Missing synthetic engine');
  const { rows, unlinked } = engineModels(engine);
  expect(engineCodesForKeys(['dupe', 'missing'])).toEqual([]);
  expect(engineCodesForKeys(['unique']).map(({ code }) => code)).toEqual([
    'AAA',
  ]);
  expect(engineCodesForKeys(['shared']).map(({ code }) => code)).toEqual([
    'AAA',
    'BBB',
  ]);
  expect(
    engineObservationsForKeys([
      'unique',
      'unique',
      'shared',
      'dupe',
      'missing',
    ]).map(({ engine: { code }, count }) => [code, count]),
  ).toEqual([
    ['AAA', 8],
    ['BBB', 9],
  ]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    path: 'maker/a/2021/',
    observed: 8,
    volumes: [1500],
    volumePartial: true,
  });
  expect(unlinked).toBe(9);
  expect(engine.observed).toBe(rows[0].observed + unlinked);
  expect(engines.find(({ code }) => code === 'LEGACY')?.retiredCount).toBe(12);
});
