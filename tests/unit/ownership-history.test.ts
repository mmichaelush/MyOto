import { expect, test } from 'vitest';
import {
  exportOwnershipPeriods,
  ownershipGap,
  ownershipHistory,
  ownershipPeriodLabel,
  parseOwnershipPeriod,
} from '../../src/domain/ownership-history';
import type { Row } from '../../src/data/types';
import { buildReport, type Report } from '../../src/domain/report';
import { vehicleTimeline } from '../../src/domain/vehicle-timeline';
import { vehicleViewModel } from '../../src/presentation/vehicle-view-model';

const now = new Date('2026-11-23T00:00:00Z');
const rows = [
  { _id: 1, baalut_dt: 202303, baalut: 'השכרה' },
  { _id: 2, baalut_dt: '2022/12', baalut: 'פרטי' },
  { _id: 3, baalut_dt: '2023-2', baalut: 'סוחר' },
  { _id: 4, baalut_dt: '2023/01', baalut: 'פרטי' },
  { _id: 5, baalut_dt: '2026-02-30', baalut: null },
  { _id: 6, baalut_dt: '2027-Q1', baalut: 'חברה' },
];

test.each([202301, '2023-2', '2023/03', '2023-Q1', '2023-03-15'])(
  'keeps official date %s at documented quarter precision',
  (date) => {
    const period = parseOwnershipPeriod(date);
    expect(period).toEqual({
      raw: date,
      valid: true,
      precision: 'quarter',
      earliest: Date.UTC(2023, 0, 1),
      latest: Date.UTC(2023, 2, 31),
    });
    expect(ownershipPeriodLabel(period)).toBe('ינואר–מרץ 2023');
  },
);

test('keeps lower and independently supported higher precision without inventing it', () => {
  expect(parseOwnershipPeriod('2023')).toMatchObject({ precision: 'year' });
  expect(parseOwnershipPeriod('2023/2', 'as-reported')).toMatchObject({
    precision: 'month',
  });
  expect(
    ownershipPeriodLabel(parseOwnershipPeriod('2024-02-29', 'as-reported')),
  ).toBe('29/02/2024');
  expect(parseOwnershipPeriod('2023-02-29', 'as-reported')).toMatchObject({
    valid: false,
  });
  expect(parseOwnershipPeriod('2023-04/15')).toMatchObject({ valid: false });
  expect(parseOwnershipPeriod(null)).toEqual({ raw: null, valid: false });
});

test('keeps same-period and unkeyed events, drops only an identical keyed repetition', () => {
  const copies = [
    ...rows,
    { ...rows[0] },
    { ...rows[0], _id: 7 },
    { baalut_dt: 202205 },
    { baalut_dt: 202205 },
  ];
  expect(ownershipHistory(copies, now).map(({ row }) => row._id)).toEqual([
    1,
    3,
    4,
    7,
    2,
    undefined,
    undefined,
    5,
    6,
  ]);
});

test('bounds observable gaps instead of inventing a month or an exact duration', () => {
  const [next, first] = ownershipHistory(
    [{ baalut_dt: '2023-01' }, { baalut_dt: '2022-12' }],
    now,
  );
  expect(ownershipGap(first, next)).toBe('1–181');
  expect(ownershipGap(next, next)).toBe('—');
  expect(exportOwnershipPeriods([first.row])[0]).toMatchObject({
    raw: '2022-12',
    precision: 'quarter',
    earliest: '2022-10-01',
    latest: '2022-12-31',
    identity: 'plate-only',
  });
});

test('keeps table and timeline order on partial, plate-only inactive reports', () => {
  const report = buildReport(
    '0123456',
    'registration',
    {
      private_cars_1: {
        rows: [{ moed_aliya_lakvish: '2021-1' }],
        fetchedAt: now.toISOString(),
        durationMs: 0,
      },
      history_2: {
        rows,
        fetchedAt: now.toISOString(),
        durationMs: 0,
        issue: 'incomplete',
      },
    },
    true,
  );
  const view = vehicleViewModel({ ...report, status: 'inactive' }, now);
  const table = view.tables.find(({ id }) => id === 'ownership-history')!;
  expect(table.note).toContain('היסטוריית הבעלויות חלקית');
  expect(table.note).toContain('ללא אימות שלדה');
  expect(table.rows.map((row) => row[1])).toEqual([
    'השכרה',
    'סוחר',
    'פרטי',
    'פרטי',
    'לא זמין',
    'חברה',
  ]);
  expect(table.rows[5][3]).toContain('מועד עתידי במקור');
  expect(table.rows.every((row) => row[2] === '—')).toBe(true);
  expect(view.highlights.some(({ id }) => id === 'ownership-count')).toBe(
    false,
  );
  const timeline = vehicleTimeline(report, now).filter(
    (row) => row.source === 'history_2',
  );
  expect(timeline.map((row) => [row.date, row.title, row.evidence])).toEqual(
    table.rows
      .slice(0, 4)
      .map(([date, type]) => [
        date,
        `תקופת בעלות מדווחת · ${type}`,
        'plate-only',
      ]),
  );
});

function chronologyReport(
  registry: Row = {
    rishum_rishon_dt: '2020-07-10',
    moed_aliya_lakvish: '2020-06',
  },
  early = '2019-Q4',
): Report {
  const reply = (...rows: Row[]) => ({
    rows,
    fetchedAt: now.toISOString(),
    durationMs: 0,
  });
  return {
    ...buildReport(
      '0123456',
      'registration',
      {
        private_cars_1: reply(registry),
        history_1: reply({ kilometer_test_aharon: 12345 }),
        history_2: reply(
          { baalut_dt: early, baalut: 'השכרה' },
          { baalut_dt: '2021-Q1', baalut: 'פרטי' },
        ),
      },
      true,
    ),
    status: 'listed',
  };
}

test('retains pre-registration ownership evidence without promoting it to a vehicle fact', () => {
  const listed = chronologyReport();
  const view = vehicleViewModel(listed, now);
  expect(
    view.tables.find(({ id }) => id === 'ownership-history')?.rows,
  ).toContainEqual([
    'אוקטובר–דצמבר 2019',
    'השכרה',
    '—',
    expect.stringContaining('חשד לסתירה'),
  ]);
  expect(JSON.stringify(view.sections)).not.toContain('first-ownership');
  expect(
    vehicleTimeline(listed, now).some(
      (row) => row.title === 'תקופת בעלות מדווחת · השכרה',
    ),
  ).toBe(false);
  expect(exportOwnershipPeriods(listed, now)).toContainEqual({
    raw: '2019-Q4',
    ownershipType: 'השכרה',
    precision: 'quarter',
    earliest: '2019-10-01',
    latest: '2019-12-31',
    status: 'chronology-suspect',
    identity: 'plate-only',
  });
  expect(listed.odometer).toEqual([
    { kilometers: 12345, engineMatched: false },
  ]);
});

const chronologyControls: { label: string; registry: Row; early: string }[] = [
  {
    label: 'only registration known',
    registry: { rishum_rishon_dt: '2020-07-10' },
    early: '2019-Q4',
  },
  {
    label: 'overlap with first-road month',
    registry: {
      rishum_rishon_dt: '2020-07-10',
      moed_aliya_lakvish: '2020-06',
    },
    early: '2020-Q2',
  },
  {
    label: 'equal endpoint and road entry',
    registry: {
      rishum_rishon_dt: '2020-07-10',
      moed_aliya_lakvish: '2020-06-30',
    },
    early: '2020-Q2',
  },
  {
    label: 'personal import',
    registry: {
      rishum_rishon_dt: '2020-07-10',
      moed_aliya_lakvish: '2020-06',
      sug_yevu: 'יבוא אישי',
    },
    early: '2019-Q4',
  },
];

test.each(chronologyControls)(
  'keeps plate evidence reported, not suspect with $label',
  ({ registry, early }) => {
    const report = chronologyReport(registry, early);
    expect(exportOwnershipPeriods(report, now)).toContainEqual(
      expect.objectContaining({
        raw: early,
        status: 'reported',
        identity: 'plate-only',
      }),
    );
    expect(
      vehicleTimeline(report, now).some(
        (row) => row.title === 'תקופת בעלות מדווחת · השכרה',
      ),
    ).toBe(true);
  },
);

test('does not flag from conflicting or partial registry evidence', () => {
  const baseline = chronologyReport();
  for (const report of [
    {
      ...baseline,
      fields: {
        ...baseline.fields,
        rishum_rishon_dt: {
          ...baseline.fields.rishum_rishon_dt,
          conflicting: true,
        },
      },
    },
    {
      ...baseline,
      sources: {
        ...baseline.sources,
        private_cars_1: {
          ...baseline.sources.private_cars_1!,
          issue: 'incomplete' as const,
        },
      },
    },
  ]) {
    expect(exportOwnershipPeriods(report, now)).toContainEqual(
      expect.objectContaining({ raw: '2019-Q4', status: 'reported' }),
    );
  }
});
