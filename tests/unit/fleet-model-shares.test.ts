import { describe, expect, it } from 'vitest';
import { fleetModelShares } from '../../src/domain/fleet-model-shares';
import type { Make } from '../../src/data/catalog';

const rows = (entries: [string, number, number][]): Make[] => [
  {
    id: 'maker',
    name: 'Maker',
    models: entries.map(([id, p, m]) => ({
      id,
      name: id,
      aliases: [],
      records: (
        [
          ['P', p],
          ['M', m],
        ] as const
      ).map(([type, active]) => ({
        id: type,
        year: 2024,
        code: 1,
        type,
        name: id,
        active,
        inactive: 300,
        variants: [
          ['A', null, null, null],
          ['B', null, null, null],
        ],
      })),
    })),
  },
];

describe('fleet model shares', () => {
  it('uses counts once per model/year/type rather than per variant or inactive row', () => {
    const [p, m] = fleetModelShares(
      rows([
        ['a', 100, 90],
        ['b', 50, 10],
      ]),
    );
    expect([p.denominator, m.denominator]).toEqual([150, 100]);
    expect(p.rows[0].share).toBe(100 / 150);
    expect(m.rows[0].share).toBe(0.9);
  });
  it('folds a tiny remainder into the last ranked model without a differencing leak', () => {
    const [p, m] = fleetModelShares(
      rows([
        ['a', 100, 0],
        ['b', 8, 0],
        ['c', 1, 0],
      ]),
    );
    expect(p.denominator).toBe(109);
    expect(p.rows.map(({ kind, active }) => [kind, active])).toEqual([
      ['model', 100],
      ['other', 9],
    ]);
    expect(m).toMatchObject({ denominator: null, rows: [] });
  });
  it('sorts ties by exact canonical path, limits to ten and reconciles remainder', () => {
    const input: [string, number, number][] = Array.from(
      { length: 12 },
      (_, i) => [String(11 - i).padStart(2, '0'), 20, 0],
    );
    const [p] = fleetModelShares(rows(input));
    expect(p.rows.slice(0, 10).map((x) => x.key)).toEqual(
      Array.from(
        { length: 10 },
        (_, i) => 'maker/' + String(i).padStart(2, '0'),
      ),
    );
    expect(p.rows.at(-1)).toMatchObject({ kind: 'other', active: 40 });
    expect(p.rows.reduce((sum, row) => sum + row.active, 0)).toBe(
      p.denominator,
    );
  });
  it('withholds a tiny denominator, while permitting a non-tiny count without a share', () => {
    const [p, m] = fleetModelShares(rows([['a', 4, 12]]));
    expect(p).toMatchObject({ denominator: null, rows: [] });
    expect(m.rows).toMatchObject([{ active: 12, share: null }]);
  });
  it('rejects a malformed count or repeated canonical model', () => {
    expect(() => fleetModelShares(rows([['a', -1, 0]]))).toThrow(RangeError);
    expect(() =>
      fleetModelShares(
        rows([
          ['a', 8, 0],
          ['a', 3, 0],
        ]),
      ),
    ).toThrow(RangeError);
  });
});
