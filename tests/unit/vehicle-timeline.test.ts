import { expect, test } from 'vitest';
import type { Reply, Row } from '../../src/data/types';
import { buildReport } from '../../src/domain/report';
import { vehicleTimeline } from '../../src/domain/vehicle-timeline';

const today = new Date('2025-08-01T10:00:00Z');
const reply = (...rows: Row[]): Reply => ({
  rows,
  fetchedAt: today.toISOString(),
  durationMs: 1,
});
const identity = { misgeret: 'synthetic-qa-timeline' };

test('keeps distinct registry events and labels the precision of plate ownership', () => {
  const report = buildReport(
    'fixture',
    'registration',
    {
      private_cars_1: reply({
        ...identity,
        rishum_rishon_dt: '2020-05',
        moed_aliya_lakvish: '20200506',
        mivchan_acharon_dt: '2025-06-17T23:30:00-05:00',
      }),
      history_2: reply({ baalut_dt: '202204', baalut: 'דוגמת בעלות' }),
      history_1: reply({ kilometer_test_aharon: 36_000 }),
    },
    true,
  );
  expect(vehicleTimeline(report, today)).toMatchObject([
    {
      title: 'טסט אחרון לפי המרשם',
      date: '17/06/2025',
      precision: 'day',
      source: 'private_cars_1',
      evidence: 'registry',
    },
    {
      title: 'תקופת בעלות מדווחת · דוגמת בעלות',
      ownershipType: 'דוגמת בעלות',
      precision: 'quarter',
      source: 'history_2',
      evidence: 'plate-only',
    },
    { title: 'עלייה לכביש', date: '06/05/2020', precision: 'day' },
    { title: 'רישום ראשון', precision: 'month' },
  ]);
});

test('retains a single valid event and drops conflicting, malformed and future dates', () => {
  const report = buildReport(
    'fixture',
    'registration',
    {
      private_cars_1: reply({
        ...identity,
        rishum_rishon_dt: '2020-02-30',
        moed_aliya_lakvish: '2030-01-01',
        mivchan_acharon_dt: '2025-02-01',
        taarich_bitzul: '2023-08-01',
      }),
      history_2: reply({ baalut_dt: '203001', baalut: 'דוגמת בעלות' }),
    },
    true,
  );
  report.fields.taarich_bitzul.conflicting = true;
  expect(vehicleTimeline(report, today)).toMatchObject([
    { title: 'טסט אחרון לפי המרשם', date: '01/02/2025' },
  ]);
  expect(vehicleTimeline({ ...report, complete: false }, today)).toEqual([]);
  expect(
    vehicleTimeline({ ...report, unverified: ['private_cars_1'] }, today),
  ).toEqual([]);
});
