import { describe, expect, it } from 'vitest';
import { modelRegistrationComparison } from '../../src/domain/model-registration-comparison';

type Snapshot = Parameters<typeof modelRegistrationComparison>[0];
const source = (overrides: Partial<Snapshot> = {}): Snapshot => ({
  fetchedAt: '2026-04-30T09:15:00.000Z',
  updatedAt: {
    monthly: '2026-04-01T05:34:48.168392',
    monthlyNoModel: '2026-03-03T05:34:51.639277',
  },
  catalogRevision: 'committed-catalog',
  months: [
    202701, 202604, 202603, 202602, 202601, 202504, 202503, 202502, 202501,
  ].map((month) => [month, 5000, 100] as const),
  modelMonths: {
    'toyota/example': [
      [202701, 4000],
      [202604, 2000],
      [202603, 1000],
      [202602, 75],
      [202601, 55],
      [202504, 500],
      [202503, 500],
      [202502, 50],
      [202501, 50],
    ],
  },
  ...overrides,
});
const run = (
  snapshot = source(),
  path = 'toyota/example',
  revision = 'committed-catalog',
) => modelRegistrationComparison(snapshot, revision, path);
const modelRows = () => source().modelMonths['toyota/example']!;

describe('exact model registration comparison', () => {
  it('uses earliest observed month and closed comparable January–February only', () => {
    expect(run()).toEqual({
      year: 2026,
      closedMonths: 2,
      current: 130,
      prior: 100,
      change: 0.3,
    });
  });

  it('rejects invalid civil dates, non-UTC capture and source revisions after capture', () => {
    expect(run(source({ fetchedAt: '2026-04-31T09:15:00Z' }))).toBeNull();
    expect(run(source({ fetchedAt: '2026-04-30T09:15:00' }))).toBeNull();
    expect(
      run(
        source({
          updatedAt: { ...source().updatedAt, monthly: '2026-04-30T25:15:00' },
        }),
      ),
    ).toBeNull();
    expect(
      run(
        source({
          updatedAt: { ...source().updatedAt, monthly: '2026-05-01T00:00:00' },
        }),
      ),
    ).toBeNull();
  });

  it('fails closed on missing snapshot metadata and malformed national rows', () => {
    const incomplete = (key: 'updatedAt' | 'months') => {
      const snapshot: Partial<Snapshot> = source();
      delete snapshot[key];
      return snapshot as Snapshot;
    };
    expect(run(incomplete('updatedAt'))).toBeNull();
    expect(run(incomplete('months'))).toBeNull();
  });

  it('ignores a trailing month without both national sources and never backfills an interior gap', () => {
    const months = source().months.map((row) =>
      row[0] === 202603 ? ([202603, 5000, null] as const) : row,
    );
    const updatedAt = {
      ...source().updatedAt,
      monthlyNoModel: '2026-04-03T05:34:51',
    };
    expect(run(source({ updatedAt, months }))?.closedMonths).toBe(2);
    const interior = months.map((row) =>
      row[0] === 202601 ? ([202601, 5000, null] as const) : row,
    );
    expect(run(source({ updatedAt, months: interior }))).toBeNull();
  });

  it('requires a complete national prior year prefix', () => {
    const months = source().months.filter(([month]) => month !== 202501);
    expect(run(source({ months }))).toBeNull();
  });

  it('rejects duplicate, invalid or overflowing national counts', () => {
    const months = source().months;
    expect(run(source({ months: [...months, months[0]] }))).toBeNull();
    expect(run(source({ months: [...months, [202613, 1, 1]] }))).toBeNull();
    expect(run(source({ months: [...months, [202610, -1, 1]] }))).toBeNull();
    expect(
      run(
        source({ months: [...months, [202610, Number.MAX_SAFE_INTEGER, 1]] }),
      ),
    ).toBeNull();
  });

  it('does not fill a missing model month or match a different path or data revision', () => {
    const partial = modelRows().filter(([month]) => month !== 202502);
    expect(
      run(source({ modelMonths: { 'toyota/example': partial } })),
    ).toBeNull();
    expect(run(source(), 'toyota/example-hybrid')).toBeNull();
    expect(run(source(), 'toyota/example', 'different-catalog')).toBeNull();
  });

  it('rejects duplicate model rows and negative, fractional or impossible counts', () => {
    const rows = modelRows();
    for (const illegal of [-1, 0.5, 5001]) {
      const bad = rows.map((row) =>
        row[0] === 202602 ? ([202602, illegal] as const) : row,
      );
      expect(
        run(source({ modelMonths: { 'toyota/example': bad } })),
      ).toBeNull();
    }
    expect(
      run(source({ modelMonths: { 'toyota/example': [...rows, rows[0]] } })),
    ).toBeNull();
  });

  it('requires 100 in both periods, but accepts an explicit reported zero in a paired month', () => {
    const rows = modelRows();
    const small = rows.map((row) =>
      row[0] === 202501 ? ([202501, 49] as const) : row,
    );
    expect(
      run(source({ modelMonths: { 'toyota/example': small } })),
    ).toBeNull();
    const zeroPrior = rows.map((row) =>
      row[0] === 202501 || row[0] === 202502 ? ([row[0], 0] as const) : row,
    );
    expect(
      run(source({ modelMonths: { 'toyota/example': zeroPrior } })),
    ).toBeNull();
    const explicit = rows.map((row) =>
      row[0] === 202501
        ? ([202501, 0] as const)
        : row[0] === 202502
          ? ([202502, 100] as const)
          : row,
    );
    expect(
      run(source({ modelMonths: { 'toyota/example': explicit } }))?.prior,
    ).toBe(100);
  });
});
