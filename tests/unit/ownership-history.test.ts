import { expect, test } from 'vitest';
import {
  exportOwnershipPeriods,
  ownershipGap,
  ownershipHistory,
  ownershipPeriodLabel,
  parseOwnershipPeriod,
} from '../../src/domain/ownership-history';
import { buildReport } from '../../src/domain/report';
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
    (row) => row[2] === 'היסטוריית בעלות לפי לוחית',
  );
  expect(timeline.map((row) => row.slice(0, 2))).toEqual(
    table.rows.slice(0, 4).map((row) => row.slice(0, 2)),
  );
});
